import { describe, expect, it } from "vitest";
import { computeSf3PeakGain } from "@/lib/ui/scoreAudio";
import {
  buildPartMixConfigs,
  computeChangedBarsLoopRange,
  dbToLinearGain,
  effectivePartGain,
  inferGmPresetFromName,
  parseAudioSettingsJson,
  parseMscxPartIds,
  parseMusicXmlPartAudio,
} from "@/lib/ui/audioMix";

describe("arrangement-matched audio mix configuration", () => {
  it("converts decibels to linear gain cleanly", () => {
    expect(dbToLinearGain(0)).toBeCloseTo(1, 5);
    expect(dbToLinearGain(-6)).toBeCloseTo(0.501, 2);
    expect(dbToLinearGain(-60)).toBe(0);
    expect(dbToLinearGain(-99)).toBe(0);
  });

  it("parses MuseScore audiosettings.json soundfont presets, mixer gain, pan, mute, and solo", () => {
    const parsed = parseAudioSettingsJson({
      master: { out: { gain: -3, muted: false } },
      tracks: [
        {
          partId: "P1",
          instrumentId: "soprano",
          in: {
            resourceMeta: {
              vendor: "Fluid",
              type: "SoundFont",
              attributes: {
                soundFontName: "MS Basic.sf3",
                presetName: "Choir Aahs",
                presetBank: 0,
                presetProgram: 52,
              },
            },
          },
          out: { gain: -6, balance: -0.35, muted: false, solo: true },
        },
        {
          partId: "P2",
          instrumentId: "bass",
          in: {
            resourceMeta: {
              attributes: { presetBank: 0, presetProgram: 32 },
            },
          },
          out: { gain: 0, balance: 25, muted: true, solo: false },
        },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.masterVolume).toBeCloseTo(dbToLinearGain(-3), 4);
    expect(parsed!.tracks).toHaveLength(2);
    expect(parsed!.tracks[0]).toMatchObject({
      partId: "P1",
      bank: 0,
      program: 52,
      presetName: "Choir Aahs",
      pan: -0.35,
      muted: false,
      solo: true,
    });
    expect(parsed!.tracks[0].volume).toBeCloseTo(0.501, 2);
    expect(parsed!.tracks[1].pan).toBeCloseTo(0.25, 4);
    expect(parsed!.tracks[1].muted).toBe(true);
  });

  it("parses MusicXML midi-instrument tags and maps 1-based GM program + channel 10 percussion", () => {
    const xml = `
      <score-partwise>
        <part-list>
          <score-part id="P1">
            <part-name>Trumpet in Bb</part-name>
            <midi-instrument id="P1-I1">
              <midi-channel>1</midi-channel>
              <midi-program>57</midi-program>
              <volume>80</volume>
              <pan>-45</pan>
            </midi-instrument>
          </score-part>
          <score-part id="P2">
            <part-name>Drumset</part-name>
            <midi-instrument id="P2-I1">
              <midi-channel>10</midi-channel>
              <midi-program>1</midi-program>
            </midi-instrument>
          </score-part>
        </part-list>
      </score-partwise>
    `;
    const parts = parseMusicXmlPartAudio(xml);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatchObject({
      partId: "P1",
      program: 56, // 57 - 1 = GM Trumpet
      isPercussion: false,
      volume: 0.8,
      pan: -0.5,
    });
    expect(parts[1]).toMatchObject({
      partId: "P2",
      bank: 128,
      program: 0,
      isPercussion: true,
    });
  });

  it("infers choir vs band instrumentation from part names contextually", () => {
    const satb = ["Soprano", "Alto", "Tenor", "Bass"];
    expect(inferGmPresetFromName("Soprano", satb)).toMatchObject({ bank: 0, program: 52 });
    expect(inferGmPresetFromName("Bass", satb)).toMatchObject({ bank: 0, program: 52 });

    const jazz = ["Trumpet", "Alto Sax", "Piano", "Bass", "Drums"];
    expect(inferGmPresetFromName("Bass", jazz)).toMatchObject({ bank: 0, program: 32 });
    expect(inferGmPresetFromName("Drums", jazz)).toMatchObject({ bank: 128, isPercussion: true });
    expect(inferGmPresetFromName("Violin I", ["Violin I", "Cello"])).toMatchObject({ program: 40 });
  });

  it("computes effective gains honoring solo, mute, and default conflicting staff soloing", () => {
    const configs = buildPartMixConfigs({
      parts: [
        { partId: "P1", name: "Soprano", staffNumbers: [1] },
        { partId: "P2", name: "Alto", staffNumbers: [2] },
        { partId: "P3", name: "Tenor", staffNumbers: [3] },
      ],
      defaultSoloStaves: [3],
    });

    expect(configs[2].solo).toBe(true);
    const anySolo = configs.some((c) => c.solo);
    expect(effectivePartGain(configs[0], anySolo)).toBe(0);
    expect(effectivePartGain(configs[1], anySolo)).toBe(0);
    expect(effectivePartGain(configs[2], anySolo)).toBe(1);
  });

  it("computes changed-bars loop range from highlighted measures", () => {
    expect(computeChangedBarsLoopRange(new Set([5, 3, 7]))).toEqual({ from: 3, to: 7 });
    expect(computeChangedBarsLoopRange(new Set())).toBeNull();
  });

  it("maps real MuseScore 4 unordered audiosettings.json (volumeDb, soloMuteState, metronome) via .mscx Part IDs", () => {
    const audioSettings = parseAudioSettingsJson({
      master: { balance: 0, volumeDb: 8 },
      tracks: [
        {
          partId: "12",
          instrumentId: "wood-blocks",
          in: {
            resourceMeta: {
              attributes: {
                presetBank: "0",
                presetName: "Woodblock",
                presetProgram: "115",
                soundFontName: "MS Basic",
              },
            },
          },
          out: { balance: 0, volumeDb: 9.3 },
          soloMuteState: { mute: false, solo: false },
        },
        {
          partId: "999",
          instrumentId: "metronome",
          in: {},
          out: { balance: 0, volumeDb: 0 },
          soloMuteState: { mute: false, solo: false },
        },
        {
          partId: "10",
          instrumentId: "tenor",
          in: {
            resourceMeta: {
              attributes: {
                presetBank: "0",
                presetName: "Grand Piano",
                presetProgram: "0",
                soundFontName: "MS Basic",
              },
            },
          },
          out: { balance: 0, volumeDb: 12 },
          soloMuteState: { mute: false, solo: false },
        },
        {
          partId: "1",
          instrumentId: "alto",
          in: {
            resourceMeta: {
              attributes: {
                presetBank: "0",
                presetName: "Grand Piano",
                presetProgram: "0",
                soundFontName: "MS Basic",
              },
            },
          },
          out: { balance: 0, volumeDb: 6 },
          soloMuteState: { mute: true, solo: false },
        },
      ],
    });

    // Metronome track is filtered out
    expect(audioSettings?.tracks).toHaveLength(3);

    const mscxPartIds = parseMscxPartIds(
      `<museScore><Score><Part id="1"></Part><Part id="10"></Part><Part id="12"></Part></Score></museScore>`,
    );
    expect(mscxPartIds).toEqual(["1", "10", "12"]);

    const configs = buildPartMixConfigs({
      parts: [
        { partId: "P1", name: "Female Solo", staffNumbers: [1] },
        { partId: "P2", name: "Male Solo", staffNumbers: [2] },
        { partId: "P3", name: "Non-Beatbox", staffNumbers: [3] },
      ],
      audioSettings,
      mscxPartIds,
    });

    // Vocal parts honor the user's Grand Piano (0:0) override + soloMuteState + relative +12 vs +6 dB mix
    expect(configs[0]).toMatchObject({
      name: "Female Solo",
      bank: 0,
      program: 0,
      presetLabel: "Grand Piano",
      muted: true,
    });
    expect(configs[1]).toMatchObject({
      name: "Male Solo",
      bank: 0,
      program: 0,
      presetLabel: "Grand Piano",
      muted: false,
    });
    expect(configs[1].volume).toBeGreaterThan(configs[0].volume);
    // Woodblock stays Woodblock (0:115) despite being first in audiosettings.json
    expect(configs[2]).toMatchObject({
      name: "Non-Beatbox",
      bank: 0,
      program: 115,
      presetLabel: "Woodblock",
    });
  });

  it("calibrates MS Basic SF3 peak gain with FluidSynth 0.4 attenuation to match Web Audio loudness", () => {
    // Piano (350 cB) and Choir Aahs (140 cB) in MS Basic.sf3 should be audible at Web-Audio-comparable levels
    // while preserving relative attenuation ordering between presets.
    const pianoGain = computeSf3PeakGain(0.72, 350);
    const choirGain = computeSf3PeakGain(0.72, 140);
    const trumpetGain = computeSf3PeakGain(0.72, 0);

    expect(pianoGain).toBeGreaterThan(0.18);
    expect(choirGain).toBeGreaterThan(pianoGain);
    expect(trumpetGain).toBeGreaterThan(choirGain);
    expect(trumpetGain).toBeLessThanOrEqual(1.35);
    expect(computeSf3PeakGain(0, 0)).toBe(0);
  });

  it("keeps baseline MuseScore parts near 1.0 while scaling louder boosted parts above baseline up to 2.0", () => {
    const parsed = parseAudioSettingsJson({
      master: { volumeDb: 0 },
      tracks: [
        { partId: "1", instrumentId: "soprano", out: { volumeDb: 0 } },
        { partId: "2", instrumentId: "solo", out: { volumeDb: 6 } },
        { partId: "3", instrumentId: "muted-loud", out: { volumeDb: 12 }, soloMuteState: { mute: true } },
      ],
    });
    expect(parsed).not.toBeNull();
    // 0 dB stays at full 1.0 baseline; +6 dB stays ~2.0 (2x louder); muted +12 dB doesn't squash active tracks
    expect(parsed!.tracks[0].volume).toBeCloseTo(1.0, 2);
    expect(parsed!.tracks[1].volume).toBeCloseTo(1.995, 2);
    expect(parsed!.tracks[1].volume / parsed!.tracks[0].volume).toBeCloseTo(1.995, 2);

    // When all active tracks are boosted (+6 dB to +12 dB), anchor the quieter baseline at ~1.0
    // and let the loudest track reach ~2.0 while preserving exact relative ratios.
    const allBoosted = parseAudioSettingsJson({
      master: { volumeDb: 0 },
      tracks: [
        { partId: "1", instrumentId: "alto", out: { volumeDb: "6" } },
        { partId: "2", instrumentId: "tenor", out: { volumeDb: 9.3 } },
        { partId: "3", instrumentId: "solo", out: { volumeDb: 12 } },
      ],
    });
    expect(allBoosted).not.toBeNull();
    expect(allBoosted!.tracks[0].volume).toBeCloseTo(1.0, 2);
    expect(allBoosted!.tracks[1].volume).toBeCloseTo(1.46, 2);
    expect(allBoosted!.tracks[2].volume).toBeCloseTo(2.0, 2);
  });
});
