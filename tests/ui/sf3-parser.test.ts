import { openSync, fstatSync, readSync, closeSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  coalesceSampleRanges,
  findPreset,
  matchZonesForNote,
  parseSf3LayoutFromHead,
  parseSf3Pdta,
  sampleByteRange,
} from "@/lib/ui/sf3Parser";

const SF3_PATH = resolve(process.cwd(), "public/soundfonts/MS Basic.sf3");

function readFileSlice(path: string, start: number, length: number): {
  bytes: Uint8Array;
  fileSize: number;
} {
  const fd = openSync(path, "r");
  try {
    const fileSize = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(length, Math.max(0, fileSize - start)));
    readSync(fd, buf, 0, buf.length, start);
    return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), fileSize };
  } finally {
    closeSync(fd);
  }
}

describe("MS Basic.sf3 SoundFont parser", () => {
  it("parses RIFF layout and pdta metadata via small head + tail slices", () => {
    const head = readFileSlice(SF3_PATH, 0, 1024);
    const layout = parseSf3LayoutFromHead(head.bytes, head.fileSize);

    expect(layout.smplDataOffset).toBeGreaterThan(400);
    expect(layout.pdtaOffset).toBeGreaterThan(50_000_000);
    expect(layout.pdtaLength).toBeGreaterThan(100_000);
    expect(layout.pdtaLength).toBeLessThan(1_000_000);

    const pdta = readFileSlice(SF3_PATH, layout.pdtaOffset, layout.pdtaLength);
    const index = parseSf3Pdta(pdta.bytes, layout);

    expect(index.presets.size).toBeGreaterThan(120);
    expect(index.samples.length).toBeGreaterThan(500);

    // Verify core ensemble presets (choir, piano, strings, brass, woodwinds, bass, drums)
    const choir = findPreset(index, 0, 52);
    const piano = findPreset(index, 0, 0);
    const violin = findPreset(index, 0, 40);
    const trumpet = findPreset(index, 0, 56);
    const flute = findPreset(index, 0, 73);
    const drums = findPreset(index, 128, 0);

    for (const preset of [choir, piano, violin, trumpet, flute, drums]) {
      expect(preset).not.toBeNull();
      expect(preset!.zones.length).toBeGreaterThan(0);
    }

    // Verify middle C (MIDI 60) resolves to a real Ogg Vorbis sample slice inside MS Basic.sf3
    const choirZones = matchZonesForNote(choir!, 60, 90);
    expect(choirZones.length).toBeGreaterThan(0);

    const sample = index.samples[choirZones[0].sampleId];
    expect(sample.isVorbis).toBe(true);
    const { startByte, endByteInclusive } = sampleByteRange(layout, sample);
    const magic = readFileSlice(SF3_PATH, startByte, 4);
    expect(Buffer.from(magic.bytes).toString("ascii")).toBe("OggS");
    expect(endByteInclusive).toBeGreaterThan(startByte);
  });

  it("coalesces contiguous and nearby sample byte ranges into fewer HTTP Range requests", () => {
    const batches = coalesceSampleRanges(
      [
        { sampleId: 3, startByte: 100_000, endByteInclusive: 119_999 },
        { sampleId: 1, startByte: 10_000, endByteInclusive: 19_999 },
        { sampleId: 2, startByte: 20_000, endByteInclusive: 34_999 }, // contiguous with #1
        { sampleId: 4, startByte: 125_000, endByteInclusive: 139_999 }, // 5 KB gap from #3
      ],
      16 * 1024,
      512 * 1024,
    );

    expect(batches).toHaveLength(2);
    expect(batches[0]).toMatchObject({ startByte: 10_000, endByteInclusive: 34_999 });
    expect(batches[0].items.map((i) => i.sampleId)).toEqual([1, 2]);
    expect(batches[1]).toMatchObject({ startByte: 100_000, endByteInclusive: 139_999 });
    expect(batches[1].items.map((i) => i.sampleId)).toEqual([3, 4]);
  });
});
