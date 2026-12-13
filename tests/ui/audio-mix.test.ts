import { describe, expect, it } from "vitest";
import {
  buildPartMixConfigs,
  computeChangedBarsLoopRange,
  dbToLinearGain,
  effectivePartGain,
  inferGmPresetFromName,
  parseAudioSettingsJson,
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
});
