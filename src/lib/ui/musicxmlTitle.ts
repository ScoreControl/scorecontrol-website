const PLACEHOLDER_TITLE_RE = /^untitled(\s+score)?$/i;

export function isPlaceholderTitle(title: string | null | undefined): boolean {
  if (!title) return true;
  const trimmed = title.trim();
  return trimmed.length === 0 || PLACEHOLDER_TITLE_RE.test(trimmed);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
}

function stripTags(xml: string): string {
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts a real display title from raw MusicXML when OSMD falls back to
 * "Untitled score" (common with MuseScore 4 exports where the visual Title
 * frame is stored in `<credit><credit-type>title</credit-type>` while
 * `<work-title>` is left at `"Untitled score"`).
 */
export function extractMusicXmlTitle(xmlText: string): string | null {
  if (!xmlText || !xmlText.includes("<")) return null;

  // 1. Prefer explicit `<credit-type>title</credit-type>` on page 1 (or unscoped).
  const creditRe = /<credit\b([^>]*)>([\s\S]*?)<\/credit>/gi;
  let bestFallbackCenterTitle: { text: string; fontSize: number } | null = null;

  let match: RegExpExecArray | null;
  while ((match = creditRe.exec(xmlText)) !== null) {
    const attrs = match[1] ?? "";
    const inner = match[2] ?? "";
    const pageMatch = /\bpage\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (pageMatch && pageMatch[1].trim() !== "1") continue;

    const types = Array.from(
      inner.matchAll(/<credit-type\b[^>]*>([\s\S]*?)<\/credit-type>/gi),
    ).map((m) => stripTags(m[1]).toLowerCase());

    const words = Array.from(
      inner.matchAll(/<credit-words\b([^>]*)>([\s\S]*?)<\/credit-words>/gi),
    );
    if (words.length === 0) continue;

    const combined = words
      .map((w) => stripTags(w[2]))
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!combined || isPlaceholderTitle(combined)) continue;

    if (types.includes("title")) {
      return combined;
    }

    // Ignore known non-title credits for the heuristic fallback.
    if (
      types.some((t) =>
        [
          "subtitle",
          "composer",
          "lyricist",
          "arranger",
          "rights",
          "page number",
        ].includes(t),
      )
    ) {
      continue;
    }

    // MuseScore sometimes exports untyped title credits centered with a large font-size.
    const firstAttrs = words[0][1] ?? "";
    const isCentered = /\bjustify\s*=\s*["']center["']/i.test(firstAttrs);
    const sizeMatch = /\bfont-size\s*=\s*["']([\d.]+)["']/i.exec(firstAttrs);
    const fontSize = sizeMatch ? Number.parseFloat(sizeMatch[1]) : 0;
    if (isCentered && fontSize >= 16) {
      if (!bestFallbackCenterTitle || fontSize > bestFallbackCenterTitle.fontSize) {
        bestFallbackCenterTitle = { text: combined, fontSize };
      }
    }
  }

  // 2. Next check `<work-title>` and `<movement-title>` if non-placeholder.
  for (const tag of ["work-title", "movement-title"]) {
    const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(
      xmlText,
    );
    if (m) {
      const candidate = stripTags(m[1]);
      if (!isPlaceholderTitle(candidate)) return candidate;
    }
  }

  // 3. Finally fall back to the largest centered untyped page-1 credit.
  if (bestFallbackCenterTitle) {
    return bestFallbackCenterTitle.text;
  }

  return null;
}

/**
 * Resolves the best display title for a loaded OSMD sheet:
 * keeps OSMD's parsed title if it isn't a placeholder, otherwise checks
 * the MusicXML `<credit-type>title</credit-type>` and optional fallbackTitle.
 */
export function resolveSheetTitle(
  osmdTitle: string | null | undefined,
  xmlText: string | null | undefined,
  fallbackTitle?: string | null,
): string | null {
  if (!isPlaceholderTitle(osmdTitle)) {
    return osmdTitle!.trim();
  }
  if (xmlText) {
    const fromXml = extractMusicXmlTitle(xmlText);
    if (fromXml) return fromXml;
  }
  if (fallbackTitle && !isPlaceholderTitle(fallbackTitle)) {
    return fallbackTitle.trim();
  }
  return null;
}
