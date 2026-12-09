import { describe, expect, it } from "vitest";
import {
  extractMusicXmlTitle,
  isPlaceholderTitle,
  resolveSheetTitle,
} from "@/lib/ui/musicxmlTitle";

describe("musicxmlTitle", () => {
  it("detects empty and MuseScore/OSMD placeholder titles", () => {
    expect(isPlaceholderTitle(null)).toBe(true);
    expect(isPlaceholderTitle("")).toBe(true);
    expect(isPlaceholderTitle("   ")).toBe(true);
    expect(isPlaceholderTitle("Untitled")).toBe(true);
    expect(isPlaceholderTitle("Untitled score")).toBe(true);
    expect(isPlaceholderTitle("Untitled Score")).toBe(true);
    expect(isPlaceholderTitle("Naya Zamaana")).toBe(false);
  });

  it("extracts <credit-type>title</credit-type> even when <work-title> is Untitled score", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="4.0">
        <work><work-title>Untitled score</work-title></work>
        <credit page="1">
          <credit-type>title</credit-type>
          <credit-words justify="center" font-size="22">Naya Zamaana</credit-words>
        </credit>
        <credit page="1">
          <credit-type>subtitle</credit-type>
          <credit-words justify="center" font-size="14">Naya Zamaana Comp Set 26-27, Arr. by Sharabh Ojha</credit-words>
        </credit>
      </score-partwise>`;

    expect(extractMusicXmlTitle(xml)).toBe("Naya Zamaana");
    expect(resolveSheetTitle("Untitled score", xml, "fallback")).toBe(
      "Naya Zamaana",
    );
  });

  it("joins multi-part credit-words and decodes XML entities", () => {
    const xml = `
      <score-partwise>
        <credit page="1">
          <credit-type>title</credit-type>
          <credit-words>Romeo &amp; Juliet</credit-words>
          <credit-words>&#8212; Overture</credit-words>
        </credit>
      </score-partwise>`;
    expect(extractMusicXmlTitle(xml)).toBe("Romeo & Juliet — Overture");
  });

  it("falls back to large centered page-1 credit when credit-type is omitted", () => {
    const xml = `
      <score-partwise>
        <work><work-title>Untitled score</work-title></work>
        <credit page="1">
          <credit-type>subtitle</credit-type>
          <credit-words justify="center" font-size="14">Arr. by Sharabh Ojha</credit-words>
        </credit>
        <credit page="1">
          <credit-words justify="center" font-size="24">Sonata in D Minor</credit-words>
        </credit>
        <credit page="2">
          <credit-words justify="center" font-size="28">Page 2 Header</credit-words>
        </credit>
      </score-partwise>`;
    expect(extractMusicXmlTitle(xml)).toBe("Sonata in D Minor");
  });

  it("preserves non-placeholder OSMD titles and uses fallbackTitle when XML has no title", () => {
    expect(resolveSheetTitle("Symphony No. 5", "<score-partwise/>", "Other")).toBe(
      "Symphony No. 5",
    );
    expect(
      resolveSheetTitle("Untitled Score", "<score-partwise/>", "My Score"),
    ).toBe("My Score");
  });
});
