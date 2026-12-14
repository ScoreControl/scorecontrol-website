import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import {
  effectivePartGain,
  type BarLoopRange,
  type PartMixConfig,
} from "./audioMix";
import {
  getSharedSoundFontBank,
  type NoteSampleRequest,
} from "./sf3Parser";

export type SoundEngine = "ms-basic" | "web-audio";

export type PlaybackEvent = {
  measureNumber: number;
  timeSec: number;
  durationSec: number;
  midi: number | null; // null = unpitched percussion
  velocity: number;
  partIndex: number;
  staffIndex: number;
};

export type PlaybackState = "idle" | "loading" | "playing" | "paused";

/**
 * Compute linear peak gain for a SoundFont 2/3 sample zone using FluidSynth's
 * 0.4 centibel attenuation factor (matching MuseScore's MS Basic.sf3 calibration)
 * and raising overall SoundFont level to match the Web Audio synth while preserving
 * relative inter-instrument and mixer part balances.
 */
export function computeSf3PeakGain(
  velocity: number,
  attenuationCb: number,
): number {
  const safeVel = Math.max(0, Math.min(1, velocity));
  const safeAtten = Math.max(0, attenuationCb);
  const attenGain = Math.pow(10, -(safeAtten * 0.4) / 200);
  return Math.min(1.35, 1.45 * safeVel * attenGain);
}

// Only one ScorePlayer plays at a time so comparing Base vs. Source or Ours vs. Theirs never overlaps.
let pauseActivePlayer: (() => void) | null = null;

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export type ExtractedScoreAudio = {
  events: PlaybackEvent[];
  totalSec: number;
  measureTimes: Map<number, number>;
  measureEndTimes: Map<number, number>;
  parts: Array<{ partId: string; name: string; staffNumbers: number[] }>;
};

/**
 * Extracts timed note events and part/staff metadata from a loaded OSMD sheet,
 * optionally bounded to a measure range.
 */
export function extractPlaybackEvents(
  osmd: OpenSheetMusicDisplay,
  fromMeasure?: number,
  toMeasure?: number,
): ExtractedScoreAudio {
  const sheet = osmd.Sheet;
  const measures = sheet?.SourceMeasures ?? [];
  const instruments = sheet?.Instruments ?? [];
  const events: PlaybackEvent[] = [];
  const measureTimes = new Map<number, number>();
  const measureEndTimes = new Map<number, number>();

  // Build ordered part list and map each Instrument / Staff to its 0-based partIndex & 1-based staffIndex.
  const parts: Array<{ partId: string; name: string; staffNumbers: number[] }> = [];
  const instToPartIndex = new Map<unknown, number>();
  const staffToIndices = new Map<unknown, { partIndex: number; staffIndex: number }>();

  let runningStaff = 1;
  instruments.forEach((inst, idx) => {
    const partId =
      (inst as unknown as { IdString?: string }).IdString || `P${idx + 1}`;
    const name =
      inst.Name || inst.NameLabel?.text || `Part ${idx + 1}`;
    const staves = inst.Staves ?? [];
    const staffNumbers: number[] = [];
    instToPartIndex.set(inst, idx);
    if (staves.length === 0) {
      staffNumbers.push(runningStaff++);
    } else {
      for (const st of staves) {
        const sNum = runningStaff++;
        staffNumbers.push(sNum);
        staffToIndices.set(st, { partIndex: idx, staffIndex: sNum });
      }
    }
    parts.push({ partId, name, staffNumbers });
  });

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
      const relWhole = container.Timestamp?.RealValue ?? 0;
      const containerTimeSec =
        elapsedSec + Math.max(0, relWhole) * secPerWholeNote;

      for (const staffEntry of container.StaffEntries ?? []) {
        if (!staffEntry) continue;
        const parentStaff = staffEntry.ParentStaff;
        const mapped = parentStaff ? staffToIndices.get(parentStaff) : undefined;
        const fallbackPartIdx =
          parentStaff?.ParentInstrument !== undefined
            ? instToPartIndex.get(parentStaff.ParentInstrument) ?? 0
            : 0;
        const partIndex = mapped?.partIndex ?? fallbackPartIdx;
        const staffIndex = mapped?.staffIndex ?? partIndex + 1;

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

            const instName = (
              note.ParentStaffEntry?.ParentStaff?.ParentInstrument as
                | { Name?: string }
                | undefined
            )?.Name?.toLowerCase();

            const isUnpitched =
              !note.Pitch ||
              Boolean(
                instName?.includes("drum") || instName?.includes("percussion"),
              );

            const midi = isUnpitched
              ? null
              : typeof note.halfTone === "number" &&
                  Number.isFinite(note.halfTone)
                ? note.halfTone + 12
                : null;

            events.push({
              measureNumber: mNum,
              timeSec: containerTimeSec,
              durationSec,
              midi,
              velocity: 0.72,
              partIndex,
              staffIndex,
            });
          }
        }
      }
    }

    const measureDurWhole =
      sm.Duration?.RealValue ??
      Math.max(
        0.25,
        (sm.AbsoluteTimestamp?.RealValue ?? measureStartReal) -
          measureStartReal || 1,
      );
    elapsedSec += measureDurWhole * secPerWholeNote;
    measureEndTimes.set(mNum, elapsedSec);
  }

  events.sort((a, b) => a.timeSec - b.timeSec);
  return { events, totalSec: elapsedSec, measureTimes, measureEndTimes, parts };
}

type PartBus = {
  gain: GainNode;
  panner: StereoPannerNode | null;
};

export class ScorePlayer {
  private events: PlaybackEvent[] = [];
  private totalSec = 0;
  private measureTimes = new Map<number, number>();
  private measureEndTimes = new Map<number, number>();
  private partMix: PartMixConfig[] = [];
  private masterVolume = 0.7;
  private masterMuted = false;
  private loopRange: BarLoopRange | null = null;
  private soundEngine: SoundEngine = "ms-basic";

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private partBuses = new Map<number, PartBus>();
  private activeNodes: AudioNode[] = [];

  private state: PlaybackState = "idle";
  private playRequestId = 0;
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
    measureEndTimes?: Map<number, number>;
  }) {
    this.stop();
    this.events = data.events;
    this.totalSec = data.totalSec;
    this.measureTimes = data.measureTimes;
    this.measureEndTimes = data.measureEndTimes ?? new Map();
  }

  setPartMix(
    parts: PartMixConfig[],
    master?: { volume?: number; muted?: boolean },
  ) {
    this.partMix = parts;
    if (master?.volume !== undefined) {
      this.masterVolume = Math.max(0, Math.min(1.5, master.volume * 0.7));
    }
    if (master?.muted !== undefined) {
      this.masterMuted = master.muted;
    }
    this.applyLiveMixerGains();
  }

  setLoopRange(range: BarLoopRange | null) {
    this.loopRange = range;
  }

  getSoundEngine(): SoundEngine {
    return this.soundEngine;
  }

  setSoundEngine(engine: SoundEngine) {
    if (this.soundEngine === engine) return;
    this.soundEngine = engine;
    if (engine === "ms-basic" && this.events.length > 0) {
      this.prefetchSoundFont();
    }
    if (this.state === "loading" && engine === "web-audio") {
      this.playRequestId += 1;
      const ctx = this.ensureContext();
      this.startPlaybackLoop(ctx);
      return;
    }
    if (this.state === "playing") {
      if (engine === "ms-basic") {
        // Re-enter play() from current offset so MS Basic samples buffer before sounding.
        this.pause();
        this.play();
      } else {
        this.silenceActiveNodes();
      }
    }
  }

  /**
   * Eagerly prefetch the MS Basic.sf3 index and raw Ogg Vorbis sample bytes for this score
   * before the user clicks Play (requires no AudioContext).
   */
  prefetchSoundFont() {
    if (this.soundEngine !== "ms-basic" || this.events.length === 0) return;
    const reqs = this.collectSampleRequests(0, 96);
    if (reqs.length === 0) return;
    void getSharedSoundFontBank().prefetchNotesRaw(reqs);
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
      // Transparent safety limiter: prevents clipping on dense chords without squashing
      // relative loudness differences between louder and quieter parts.
      comp.threshold.value = -3;
      comp.knee.value = 6;
      comp.ratio.value = 3;
      const gain = this.ctx.createGain();
      gain.gain.value = this.masterMuted ? 0 : this.masterVolume;
      gain.connect(comp);
      comp.connect(this.ctx.destination);
      this.masterGain = gain;
      this.partBuses.clear();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private getPartBus(partIndex: number): GainNode {
    const ctx = this.ensureContext();
    const existing = this.partBuses.get(partIndex);
    if (existing) return existing.gain;

    const gain = ctx.createGain();
    const anySolo = this.partMix.some((p) => p.solo);
    const cfg = this.partMix[partIndex];
    gain.gain.value = cfg ? effectivePartGain(cfg, anySolo) : 1;

    let panner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === "function") {
      panner = ctx.createStereoPanner();
      if (cfg) {
        panner.pan.value = Math.max(-1, Math.min(1, cfg.pan));
      }
      gain.connect(panner);
      panner.connect(this.masterGain!);
    } else {
      gain.connect(this.masterGain!);
    }
    this.partBuses.set(partIndex, { gain, panner });
    return gain;
  }

  private applyLiveMixerGains() {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(
      this.masterMuted ? 0 : this.masterVolume,
      now,
      0.015,
    );

    const anySolo = this.partMix.some((p) => p.solo);
    for (const [partIdx, bus] of this.partBuses.entries()) {
      const cfg = this.partMix[partIdx];
      const targetGain = cfg ? effectivePartGain(cfg, anySolo) : 1;
      bus.gain.gain.setTargetAtTime(targetGain, now, 0.015);
      if (bus.panner && cfg) {
        bus.panner.pan.setTargetAtTime(
          Math.max(-1, Math.min(1, cfg.pan)),
          now,
          0.015,
        );
      }
    }
  }

  private silenceActiveNodes() {
    for (const node of this.activeNodes) {
      try {
        if (
          "stop" in node &&
          typeof (node as OscillatorNode).stop === "function"
        ) {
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
    const partBus = this.getPartBus(ev.partIndex);
    const cfg = this.partMix[ev.partIndex];
    const bank = cfg?.bank ?? (ev.midi === null ? 128 : 0);
    const program = cfg?.program ?? 0;
    const midiNote = ev.midi ?? 38; // GM acoustic snare fallback for unpitched percussion
    const velocity127 = Math.max(20, Math.min(127, Math.round(ev.velocity * 127)));

    // 1. Try real MuseScore MS Basic.sf3 SoundFont sample playback when MS Basic is selected
    if (this.soundEngine === "ms-basic") {
      const sfBank = getSharedSoundFontBank();
      const sfMatches = sfBank.resolveForPlayback(
        ctx,
        bank,
        program,
        midiNote,
        velocity127,
      );

      if (sfMatches && sfMatches.length > 0) {
        const dur = Math.min(ev.durationSec, 8);
        for (const { buffer, zone, sample } of sfMatches) {
          const src = ctx.createBufferSource();
          src.buffer = buffer;

          const semitones =
            midiNote -
            zone.rootKey +
            zone.coarseTune +
            zone.fineTune / 100;
          src.playbackRate.setValueAtTime(Math.pow(2, semitones / 12), start);

          const shouldLoop =
            (zone.sampleModes === 1 || zone.sampleModes === 3) &&
            sample.loopEnd > sample.loopStart &&
            sample.sampleRate > 0;
          if (shouldLoop) {
            src.loop = true;
            src.loopStart = sample.loopStart / sample.sampleRate;
            src.loopEnd = Math.min(
              buffer.duration,
              sample.loopEnd / sample.sampleRate,
            );
          }

          const env = ctx.createGain();
          const peakGain = computeSf3PeakGain(ev.velocity, zone.attenuationCb);
          const release = Math.min(zone.releaseSec, 0.45);
          const stopAt = start + dur + release;

          env.gain.setValueAtTime(0.0005, start);
          env.gain.linearRampToValueAtTime(peakGain, start + 0.012);
          env.gain.setValueAtTime(peakGain * 0.9, start + Math.max(0.02, dur));
          env.gain.exponentialRampToValueAtTime(0.0005, stopAt);

          src.connect(env);
          env.connect(partBus);
          src.start(start);
          src.stop(stopAt + 0.02);

          this.activeNodes.push(src, env);
          src.onended = () => {
            src.disconnect();
            env.disconnect();
          };
        }
        return;
      }

      // Never fall back to Web Audio synth while MS Basic is active and available.
      if (!sfBank.isUnavailable()) {
        return;
      }
    }

    // 2. Web Audio oscillator synth (selected explicitly, or fallback if browser cannot decode SF3)
    if (ev.midi === null) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(180, start);
      osc.frequency.exponentialRampToValueAtTime(60, start + 0.055);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.28, start + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0008, start + 0.06);
      osc.connect(env);
      env.connect(partBus);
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

    // Shape waveform subtly by GM family (choir/strings softer sine/triangle, brass brighter sawtooth)
    const isBrass = program >= 56 && program <= 63;
    const isChoir = program >= 52 && program <= 55;
    osc.type = isBrass ? "sawtooth" : isChoir ? "sine" : "triangle";
    osc.frequency.setValueAtTime(freq, start);
    harmonic.type = "sine";
    harmonic.frequency.setValueAtTime(freq * 2, start);
    harmGain.gain.setValueAtTime(isChoir ? 0.22 : isBrass ? 0.14 : 0.18, start);

    const attack = isChoir ? Math.min(0.06, dur * 0.25) : Math.min(0.015, dur * 0.2);
    const release = Math.min(0.08, dur * 0.35);
    const sustainEnd = Math.max(start + attack + 0.01, start + dur - release);
    const level = 0.24 * ev.velocity;

    env.gain.setValueAtTime(0.0008, start);
    env.gain.linearRampToValueAtTime(level, start + attack);
    env.gain.setValueAtTime(level * 0.85, sustainEnd);
    env.gain.exponentialRampToValueAtTime(0.0008, start + dur);

    osc.connect(env);
    harmonic.connect(harmGain);
    harmGain.connect(env);
    env.connect(partBus);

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

  private getLoopBoundsSec(): { startSec: number; endSec: number } | null {
    if (!this.loopRange) return null;
    const startSec = this.measureTimes.get(this.loopRange.from);
    const endSec = this.measureEndTimes.get(this.loopRange.to);
    if (startSec === undefined || endSec === undefined || endSec <= startSec) {
      return null;
    }
    return { startSec, endSec };
  }

  private currentMeasureAt(sec: number): number | null {
    let active: number | null = null;
    for (const [m, t] of this.measureTimes.entries()) {
      if (t <= sec + 0.02) active = m;
      else break;
    }
    return active;
  }

  private seekIndexToOffset(sec: number) {
    this.nextEventIdx = 0;
    while (
      this.nextEventIdx < this.events.length &&
      this.events[this.nextEventIdx].timeSec < sec - 0.01
    ) {
      this.nextEventIdx += 1;
    }
  }

  private pump() {
    if (this.state !== "playing" || !this.ctx) return;
    const nowOffset =
      this.ctx.currentTime - this.startedAtCtxSec + this.offsetSec;
    const lookaheadSec = 0.25;
    const loop = this.getLoopBoundsSec();
    const effectiveEnd = loop ? loop.endSec : this.totalSec;

    while (
      this.nextEventIdx < this.events.length &&
      this.events[this.nextEventIdx].timeSec <=
        Math.min(nowOffset + lookaheadSec, effectiveEnd - 0.005)
    ) {
      const ev = this.events[this.nextEventIdx];
      const whenCtx = this.startedAtCtxSec + (ev.timeSec - this.offsetSec);
      this.scheduleNote(ev, whenCtx);
      this.nextEventIdx += 1;
    }

    if (loop && nowOffset >= loop.endSec - 0.02) {
      // Seamless wrap back to loop start measure
      this.offsetSec = loop.startSec;
      this.startedAtCtxSec = this.ctx.currentTime;
      this.seekIndexToOffset(loop.startSec);
      this.onUpdate({
        state: "playing",
        currentMeasure: this.currentMeasureAt(loop.startSec),
        progress: this.totalSec > 0 ? Math.min(1, loop.startSec / this.totalSec) : 0,
      });
      return;
    }

    if (!loop && nowOffset >= this.totalSec + 0.1) {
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

  private collectSampleRequests(
    fromSec: number,
    limit: number,
    skipKeys?: Set<string>,
  ): NoteSampleRequest[] {
    const seen = skipKeys ?? new Set<string>();
    const reqs: NoteSampleRequest[] = [];
    for (const ev of this.events) {
      if (ev.timeSec < fromSec - 0.01) continue;
      const cfg = this.partMix[ev.partIndex];
      const b = cfg?.bank ?? (ev.midi === null ? 128 : 0);
      const p = cfg?.program ?? 0;
      const m = ev.midi ?? 38;
      const vel = Math.max(20, Math.min(127, Math.round(ev.velocity * 127)));
      const key = `${b}:${p}:${m}:${vel}`;
      if (!seen.has(key)) {
        seen.add(key);
        reqs.push({ bank: b, program: p, midi: m, velocity127: vel });
      }
      if (reqs.length >= limit) break;
    }
    return reqs;
  }

  private startPlaybackLoop(ctx: AudioContext) {
    this.startedAtCtxSec = ctx.currentTime;
    this.state = "playing";
    this.seekIndexToOffset(this.offsetSec);
    this.applyLiveMixerGains();

    this.pump();
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.pump(), 60);
  }

  play() {
    if (!this.hasAudio()) return;
    if (pauseActivePlayer && pauseActivePlayer !== this.pauseSelf) {
      pauseActivePlayer();
    }
    pauseActivePlayer = this.pauseSelf;

    const ctx = this.ensureContext();
    const loop = this.getLoopBoundsSec();
    if (loop && (this.offsetSec < loop.startSec || this.offsetSec >= loop.endSec)) {
      this.offsetSec = loop.startSec;
    }

    if (this.soundEngine === "web-audio") {
      this.playRequestId += 1;
      this.startPlaybackLoop(ctx);
      return;
    }

    // MS Basic mode: buffer until upcoming SoundFont samples are decoded so Web Audio never plays first.
    const sfBank = getSharedSoundFontBank();
    const seen = new Set<string>();
    const priorityReqs = this.collectSampleRequests(this.offsetSec, 32, seen);
    const remainingReqs = this.collectSampleRequests(0, 96, seen);

    if (sfBank.isUnavailable() || sfBank.areNotesDecoded(priorityReqs)) {
      if (remainingReqs.length > 0 && !sfBank.isUnavailable()) {
        void sfBank.preloadNotes(ctx, remainingReqs);
      }
      this.playRequestId += 1;
      this.startPlaybackLoop(ctx);
      return;
    }

    const reqId = ++this.playRequestId;
    this.state = "loading";
    this.onUpdate({
      state: "loading",
      currentMeasure: this.currentMeasureAt(this.offsetSec),
      progress: this.totalSec > 0 ? Math.min(1, this.offsetSec / this.totalSec) : 0,
    });

    void sfBank.preloadNotes(ctx, priorityReqs).then(() => {
      if (
        reqId !== this.playRequestId ||
        this.state !== "loading" ||
        this.soundEngine !== "ms-basic"
      ) {
        return;
      }
      if (remainingReqs.length > 0 && !sfBank.isUnavailable()) {
        void sfBank.preloadNotes(ctx, remainingReqs);
      }
      this.startPlaybackLoop(ctx);
    });
  }

  pause() {
    if (this.state === "loading") {
      this.playRequestId += 1;
      this.state = "paused";
      this.onUpdate({
        state: "paused",
        currentMeasure: this.currentMeasureAt(this.offsetSec),
        progress: this.totalSec > 0 ? Math.min(1, this.offsetSec / this.totalSec) : 0,
      });
      return;
    }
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
    this.playRequestId += 1;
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
    const wasPlaying = this.state === "playing" || this.state === "loading";
    this.playRequestId += 1;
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
    this.partBuses.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
