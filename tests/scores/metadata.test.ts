import { describe, expect, it } from "vitest";
import { extractMetadata } from "@/lib/scores/metadata";

const encode = (text: string) => new TextEncoder().encode(text);
const SCORE = `<?xml version="1.0"?>
<score-partwise version="4.0">
  <work><work-title>Sonata in F# minor</work-title></work>
  <identification>
    <creator type="composer">A. Composer</creator>
    <creator type="lyricist">L. Writer</creator>
  </identification>
  <credit page="1"><credit-type>subtitle</credit-type><credit-words>for two players</credit-words></credit>
  <part-list>
    <score-part id="P1"><part-name>Violin I</part-name><score-instrument id="P1-I1"><instrument-name>Violin</instrument-name></score-instrument></score-part>
    <score-part id="P2"><part-name>Cello</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1"><attributes><key><fifths>3</fifths><mode>minor</mode></key><time symbol="common"><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <direction><sound tempo="96.5"/></direction></measure>
    <measure number="2"><note/></measure><measure number="3"><note/></measure>
  </part>
  <part id="P2"><measure number="1"><note/></measure></part>
</score-partwise>`;

describe("extractMetadata", () => {
  it("reads titles, creators, the opening key, meter, and tempo, and the parts", () => {
    expect(extractMetadata(encode(SCORE))).toEqual({
      title: "Sonata in F# minor", subtitle: "for two players", composer: "A. Composer", arranger: null, lyricist: "L. Writer",
      keySignature: "F# minor", timeSignature: "4/4", tempoBpm: 96.5, measureCount: 3,
      parts: [{ id: "P1", name: "Violin I", instrument: "Violin" }, { id: "P2", name: "Cello", instrument: null }],
    });
  });

  it("names flat major keys, leaves missing facts null, and skips non-MusicXML", () => {
    const flat = extractMetadata(encode(`<score-partwise><part-list><score-part id="P1"><part-name>Horn</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><key><fifths>-3</fifths></key></attributes></measure></part></score-partwise>`))!;
    expect(flat).toMatchObject({ title: null, keySignature: "Eb major", timeSignature: null, tempoBpm: null, composer: null, measureCount: 1 });
    expect(extractMetadata(new Uint8Array([0x50, 0x4b, 3, 4]))).toBeNull();
  });
});
