import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";

export type PlaybackEvent = {
  measureNumber: number;
  timeSec: number;
  durationSec: number;
  midi: number | null; // null = unpitched percussion
  velocity: number;
};

export type PlaybackState = "idle" | "playing" | "paused";

// Only one ScorePlayer plays at a time so comparing Base vs. Source or Ours vs. Theirs never overlaps.
let pauseActivePlayer: (() => void) | null = null;

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Extracts timed note events from a loaded OSMD sheet, optionally bounded to a measure range.
 * Handles tempo changes, multi-part polyphony, tied notes, and unpitched percussion.
 */
export function extractPlaybackEvents(
  osmd: OpenSheetMusicDisplay,
  fromMeasure?: number,
  toMeasure?: number,
): { events: PlaybackEvent[]; totalSec: number; measureTimes: Map<number, number> } {
  const sheet = osmd.Sheet;
  const measures = sheet?.SourceMeasures ?? [];
  const events: PlaybackEvent[] = [];
  const measureTimes = new Map<number, number>();

  const minM = fromMeasure ?? 1;
  const maxM = toMeasure ?? Number.MAX_SAFE_INTEGER;

  let bpm = sheet?.DefaultStartTempoInBpm || 110;
  let elapsedSec = 0;

  for (const sm of measures) {
    const mNum = sm.MeasureNumber;
    if (sm.TempoInBPM && sm.TempoInBPM > 0) {
      bpm = sm.TempoInBPM;
    }
    if (mNum < minM) continue;
    if (mNum > maxM) break;

    measureTimes.set(mNum, elapsedSec);
    const secPerWholeNote = (4 * 60) / bpm;
    const measureStartReal = sm.AbsoluteTimestamp?.RealValue ?? 0;

    for (const container of sm.VerticalSourceStaffEntryContainers ?? []) {
      if (!container) continue;
      const relWhole =
        (container.Timestamp?.RealValue ?? 0);
      const containerTimeSec = elapsedSec + Math.max(0, relWhole) * secPerWholeNote;

      for (const staffEntry of container.StaffEntries ?? []) {
        if (!staffEntry) continue;
        for (const voiceEntry of staffEntry.VoiceEntries ?? []) {
          if (!voiceEntry) continue;
          for (const note of voiceEntry.Notes ?? []) {
            if (!note || note.isRest()) continue;
            // Skip tied continuations; the tie's StartNote carries the combined duration.
            if (note.NoteTie && note.NoteTie.StartNote !== note) continue;

            let wholeLen = note.Length?.RealValue ?? 0.25;
            if (note.NoteTie && note.NoteTie.Notes?.length > 1) {
              wholeLen = note.NoteTie.Notes.reduce(
                (sum, tied) => sum + (tied?.Length?.RealValue ?? 0),
                0,
              );
            }
            const durationSec = Math.max(0.05, wholeLen * secPerWholeNote);

            const isUnpitched =
              !note.Pitch ||
              Boolean(
                (note.ParentStaffEntry?.ParentStaff?.ParentInstrument as
                  | { MidiInstrumentId?: number; Name?: string }
                  | undefined)?.Name
                  ?.toLowerCase()
                  .includes("drum") ||
                  (note.ParentStaffEntry?.ParentStaff?.ParentInstrument as
                    | { Name?: string }
                    | undefined)?.Name
                    ?.toLowerCase()
                    .includes("percussion"),
              );

            const midi = isUnpitched
              ? null
              : typeof note.halfTone === "number" && Number.isFinite(note.halfTone)
                ? note.halfTone + 12
                : null;

            events.push({
              measureNumber: mNum,
              timeSec: containerTimeSec,
              durationSec,
              midi,
              velocity: 0.22,
            });
          }
        }
      }
    }

    const measureDurWhole =
      sm.Duration?.RealValue ??
      Math.max(0.25, (sm.AbsoluteTimestamp?.RealValue ?? measureStartReal) - measureStartReal || 1);
    elapsedSec += measureDurWhole * secPerWholeNote;
  }

  events.sort((a, b) => a.timeSec - b.timeSec);
  return { events, totalSec: elapsedSec, measureTimes };
}

export class ScorePlayer {
  private events: PlaybackEvent[] = [];
  private totalSec = 0;
  private measureTimes = new Map<number, number>();
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: AudioNode[] = [];

  private state: PlaybackState = "idle";
  private startedAtCtxSec = 0;
  private offsetSec = 0;
  private nextEventIdx = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  private onUpdate: (info: {
    state: PlaybackState;
    currentMeasure: number | null;
    progress: number;
  }) => void;
  private onEnded?: () => void;

  constructor(
    onUpdate: (info: {
      state: PlaybackState;
      currentMeasure: number | null;
      progress: number;
    }) => void,
    onEnded?: () => void,
  ) {
    this.onUpdate = onUpdate;
    this.onEnded = onEnded;
  }

  load(data: {
    events: PlaybackEvent[];
    totalSec: number;
    measureTimes: Map<number, number>;
  }) {
    this.stop();
    this.events = data.events;
    this.totalSec = data.totalSec;
    this.measureTimes = data.measureTimes;
  }

  hasAudio(): boolean {
    return this.events.length > 0 && this.totalSec > 0;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AudioCtx();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      const gain = this.ctx.createGain();
      gain.gain.value = 0.55;
      gain.connect(comp);
      comp.connect(this.ctx.destination);
      this.masterGain = gain;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private silenceActiveNodes() {
    for (const node of this.activeNodes) {
      try {
        if ("stop" in node && typeof (node as OscillatorNode).stop === "function") {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeNodes = [];
  }

  private scheduleNote(ev: PlaybackEvent, whenCtxSec: number) {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const start = Math.max(ctx.currentTime, whenCtxSec);

    if (ev.midi === null) {
      // Short percussive tick for unpitched percussion
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(180, start);
      osc.frequency.exponentialRampToValueAtTime(60, start + 0.055);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.28, start + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0008, start + 0.06);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.07);
      this.activeNodes.push(osc, env);
      osc.onended = () => {
        osc.disconnect();
        env.disconnect();
      };
      return;
    }

    const freq = midiToFreq(ev.midi);
    const dur = Math.min(ev.durationSec, 6);
    const osc = ctx.createOscillator();
    const harmonic = ctx.createOscillator();
    const env = ctx.createGain();
    const harmGain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, start);
    harmonic.type = "sine";
    harmonic.frequency.setValueAtTime(freq * 2, start);
    harmGain.gain.setValueAtTime(0.18, start);

    const attack = Math.min(0.015, dur * 0.2);
    const release = Math.min(0.08, dur * 0.35);
    const sustainEnd = Math.max(start + attack + 0.01, start + dur - release);

    env.gain.setValueAtTime(0.0008, start);
    env.gain.linearRampToValueAtTime(ev.velocity, start + attack);
    env.gain.setValueAtTime(ev.velocity * 0.85, sustainEnd);
    env.gain.exponentialRampToValueAtTime(0.0008, start + dur);

    osc.connect(env);
    harmonic.connect(harmGain);
    harmGain.connect(env);
    env.connect(this.masterGain);

    osc.start(start);
    harmonic.start(start);
    osc.stop(start + dur + 0.02);
    harmonic.stop(start + dur + 0.02);

    this.activeNodes.push(osc, harmonic, env, harmGain);
    osc.onended = () => {
      osc.disconnect();
      harmonic.disconnect();
      env.disconnect();
      harmGain.disconnect();
    };
  }

  private currentMeasureAt(sec: number): number | null {
    let active: number | null = null;
    for (const [m, t] of this.measureTimes.entries()) {
      if (t <= sec + 0.02) active = m;
      else break;
    }
    return active;
  }

  private pump() {
    if (this.state !== "playing" || !this.ctx) return;
    const nowOffset = this.ctx.currentTime - this.startedAtCtxSec + this.offsetSec;
    const lookaheadSec = 0.25;

    while (
      this.nextEventIdx < this.events.length &&
      this.events[this.nextEventIdx].timeSec <= nowOffset + lookaheadSec
    ) {
      const ev = this.events[this.nextEventIdx];
      const whenCtx = this.startedAtCtxSec + (ev.timeSec - this.offsetSec);
      this.scheduleNote(ev, whenCtx);
      this.nextEventIdx += 1;
    }

    if (nowOffset >= this.totalSec + 0.1) {
      this.stop();
      this.onEnded?.();
      return;
    }

    this.onUpdate({
      state: "playing",
      currentMeasure: this.currentMeasureAt(nowOffset),
      progress: this.totalSec > 0 ? Math.min(1, nowOffset / this.totalSec) : 0,
    });
  }

  private readonly pauseSelf = () => this.pause();

  play() {
    if (!this.hasAudio()) return;
    if (pauseActivePlayer && pauseActivePlayer !== this.pauseSelf) {
      pauseActivePlayer();
    }
    pauseActivePlayer = this.pauseSelf;

    const ctx = this.ensureContext();
    this.startedAtCtxSec = ctx.currentTime;
    this.state = "playing";

    this.nextEventIdx = 0;
    while (
      this.nextEventIdx < this.events.length &&
      this.events[this.nextEventIdx].timeSec < this.offsetSec - 0.01
    ) {
      this.nextEventIdx += 1;
    }

    this.pump();
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.pump(), 60);
  }

  pause() {
    if (this.state !== "playing") return;
    if (this.ctx) {
      this.offsetSec = Math.max(
        0,
        this.ctx.currentTime - this.startedAtCtxSec + this.offsetSec,
      );
    }
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.silenceActiveNodes();
    this.state = "paused";
    this.onUpdate({
      state: "paused",
      currentMeasure: this.currentMeasureAt(this.offsetSec),
      progress: this.totalSec > 0 ? Math.min(1, this.offsetSec / this.totalSec) : 0,
    });
  }

  stop() {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.silenceActiveNodes();
    this.offsetSec = 0;
    this.nextEventIdx = 0;
    this.state = "idle";
    if (pauseActivePlayer === this.pauseSelf) pauseActivePlayer = null;
    this.onUpdate({ state: "idle", currentMeasure: null, progress: 0 });
  }

  seekToMeasure(measureNumber: number) {
    const targetSec = this.measureTimes.get(measureNumber);
    if (targetSec === undefined) return;
    const wasPlaying = this.state === "playing";
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.silenceActiveNodes();
    this.offsetSec = targetSec;
    if (wasPlaying) {
      this.play();
    } else {
      this.state = "paused";
      this.onUpdate({
        state: "paused",
        currentMeasure: measureNumber,
        progress: this.totalSec > 0 ? Math.min(1, targetSec / this.totalSec) : 0,
      });
    }
  }

  dispose() {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
