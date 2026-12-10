"""Diff and merge on local files, returning JSON-ready dicts. No HTTP or Storage here, so it is easy to test.

The diff runs musicdiff on MusicXML (no MuseScore program needed), plus the MuseScore audio and metadata
layers when both inputs are .mscz files. The merge runs musicdiff's measure-level 3-way merge on .mscz
files, which only unzips and edits XML.
"""

from __future__ import annotations

import re
import sys
import tempfile
import traceback
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

ENGINE_VERSION = "musicdiff-new-library@26ee46e"

# The location header musicdiff's text output puts before each change, e.g. "@@ measure 3b, staff 2, beat 1.5 @@".
# Mirrors LOC_PATTERN in musicdiff/visualization.py at the pinned commit; tests fail if the format changes.
_LOCATION = re.compile(r"^@@ measure (\d+)(\w*), staff (\d+), beat ([^@]+?) @@$")
_CHANGE = re.compile(r"^([+-])\((\w[^)]*)\) ?(.*)$")
MAX_CHANGES = 500
MAX_TEXT = 300
MAX_COLORED_XML_BYTES = 1_500_000
REMOVED_COLOR = "#dc2626"
ADDED_COLOR = "#15803d"


class UnreadableScore(Exception):
    """An input file isn't a readable score (corrupt zip, malformed XML). Retrying won't help."""


def _check_musicxml(path: Path, name: str) -> None:
    if zipfile.is_zipfile(path):
        try:
            with zipfile.ZipFile(path) as archive:
                names = archive.namelist()
                inner: str | None = None
                if "META-INF/container.xml" in names:
                    container = ET.fromstring(archive.read("META-INF/container.xml"))
                    inner = next(
                        (el.get("full-path") for el in container.iter() if el.tag.endswith("rootfile") and el.get("full-path")),
                        None,
                    )
                if not inner or inner not in names:
                    inner = next(
                        (n for n in names if not n.startswith("META-INF/") and n.lower().endswith((".musicxml", ".xml"))),
                        None,
                    )
                if inner is None:
                    raise UnreadableScore(f"{name} has no MusicXML score inside.")
                root = ET.fromstring(archive.read(inner))
        except (zipfile.BadZipFile, KeyError, ET.ParseError) as error:
            raise UnreadableScore(f"{name} isn't valid compressed MusicXML ({error}).") from error
    else:
        try:
            root = ET.parse(path).getroot()
        except ET.ParseError as error:
            raise UnreadableScore(f"{name} isn't valid MusicXML ({error}).") from error
    if root.tag not in ("score-partwise", "score-timewise"):
        raise UnreadableScore(f"{name} isn't a MusicXML score.")


def _check_musescore(path: Path, name: str) -> None:
    if path.suffix.lower() == ".mscx" and not zipfile.is_zipfile(path):
        try:
            root = ET.parse(path).getroot()
        except ET.ParseError as error:
            raise UnreadableScore(f"{name} isn't a readable MuseScore file ({error}).") from error
        if root.tag != "museScore":
            raise UnreadableScore(f"{name} isn't a MuseScore (.mscx) score.")
        return
    try:
        with zipfile.ZipFile(path) as archive:
            inner = next((n for n in archive.namelist() if n.endswith(".mscx")), None)
            if inner is None:
                raise UnreadableScore(f"{name} has no score inside.")
            ET.fromstring(archive.read(inner))
    except (zipfile.BadZipFile, ET.ParseError) as error:
        raise UnreadableScore(f"{name} isn't a readable MuseScore file ({error}).") from error


def _music21_errors() -> tuple[type[BaseException], ...]:
    from music21.exceptions21 import Music21Exception

    return (Music21Exception,)


def _clip(text: str) -> str:
    return text if len(text) <= MAX_TEXT else text[: MAX_TEXT - 1] + "…"


def parse_changes(text: str) -> list[dict[str, Any]]:
    """Turns musicdiff's text output into a list of changes with their location.

    Each change is {measure, staff, beat, kind, before, after}: measure is a string (it can carry a suffix,
    "3b"), staff is 1-based in score order as music21 counts staves (a piano's two staves are separate
    numbers; 0 means score-level, such as metadata), and kind is the object type
    ("Note", "Glissando", ...). A removed object has only `before`, an added one only `after`, and an
    edited one both.
    """
    changes: list[dict[str, Any]] = []
    location: dict[str, Any] = {"measure": None, "staff": None, "beat": None}
    current: dict[str, Any] | None = None
    for raw in text.splitlines():
        line = raw.rstrip()
        if line.startswith(("--- ", "+++ ")):
            continue  # file headers; change lines start with "-(" or "+("
        found = _LOCATION.match(line)
        if found:
            location = {"measure": found.group(1) + found.group(2), "staff": int(found.group(3)), "beat": found.group(4)}
            current = None
            continue
        if line.startswith("@@"):
            location = {"measure": None, "staff": None, "beat": None}
            current = None
            continue
        change = _CHANGE.match(line)
        if not change:
            continue
        sign, kind, body = change.groups()
        kind = kind.split(":")[0]
        if sign == "-" or current is None or current.get("after") is not None or current["kind"] != kind:
            current = {**location, "kind": kind, "before": None, "after": None}
            changes.append(current)
        current["before" if sign == "-" else "after"] = _clip(body)
    # Deduplicate identical consecutive/repeated ops (e.g. duplicate beam ops on the same beat).
    seen: set[tuple[Any, ...]] = set()
    unique: list[dict[str, Any]] = []
    for c in changes:
        key = (c["measure"], c["staff"], c["beat"], c["kind"], c["before"], c["after"])
        if key not in seen:
            seen.add(key)
            unique.append(c)
    return unique


def _export_colored_musicxml(score: Any) -> str | None:
    """Serialize a music21 Score marked by Visualization.mark_diffs to MusicXML (within Vercel size cap)."""
    try:
        with tempfile.TemporaryDirectory(prefix="sc-mxml-") as tmp:
            out_path = Path(tmp) / "colored.musicxml"
            score.write("musicxml", makeNotation=False, fp=out_path)
            raw = out_path.read_bytes()
            if len(raw) > MAX_COLORED_XML_BYTES:
                return None
            return raw.decode("utf-8", errors="replace")
    except Exception:  # noqa: BLE001 (colored export is an enhancement; never fail the diff)
        traceback.print_exc(file=sys.stderr)
        return None


def diff_files(before: Path, after: Path, before_native: Path | None = None, after_native: Path | None = None) -> dict[str, Any]:
    """Notation changes between two MusicXML/MXL files, plus colored MusicXML and optional audio/metadata."""
    import converter21
    import music21 as m21
    from musicdiff import AnnScore, Comparison, DetailLevel, Visualization, diff_scores

    _check_musicxml(before, "The earlier version")
    _check_musicxml(after, "The later version")
    try:
        converter21.register()
        sc1 = m21.converter.parse(before, forceSource=True)
        sc2 = m21.converter.parse(after, forceSource=True)
        ann1 = AnnScore(sc1, DetailLevel.Default)
        ann2 = AnnScore(sc2, DetailLevel.Default)
        ops, cost = Comparison.annotated_scores_diff(ann1, ann2)
        notation_text = Visualization.get_text_output(sc1, sc2, ops, score1Name=str(before), score2Name=str(after)) or ""
    except _music21_errors() as error:
        raise UnreadableScore(f"The score couldn't be read ({error}).") from error

    colored_before_xml: str | None = None
    colored_after_xml: str | None = None
    if cost > 0 and ops:
        # Mark up both scores in pure Python using musicdiff's own Visualization.mark_diffs
        # (red on before/removed, green on after/added) without requiring MuseScore or PDF output.
        orig_colors = dict(Visualization.COLOR_FOR_OPNAME)
        try:
            Visualization.COLOR_FOR_OPNAME = {
                "inserted": ADDED_COLOR,
                "deleted": REMOVED_COLOR,
                "changed": REMOVED_COLOR,
            }
            Visualization.mark_diffs(sc1, sc2, ops)
            colored_before_xml = _export_colored_musicxml(sc1)
            raw_after = _export_colored_musicxml(sc2)
            if raw_after is not None:
                # On the "after" score, changed elements should display green alongside insertions.
                colored_after_xml = (
                    raw_after.replace(REMOVED_COLOR.upper(), ADDED_COLOR.upper())
                    .replace(REMOVED_COLOR.lower(), ADDED_COLOR.lower())
                )
        except Exception:  # noqa: BLE001
            traceback.print_exc(file=sys.stderr)
        finally:
            Visualization.COLOR_FOR_OPNAME = orig_colors

    changes = parse_changes(notation_text)
    result: dict[str, Any] = {
        "engine": ENGINE_VERSION,
        "cost": int(cost or 0),
        "truncated": len(changes) > MAX_CHANGES,
        "changes": changes[:MAX_CHANGES],
        "audio": None,
        "metadata": None,
        "colored_before_xml": colored_before_xml,
        "colored_after_xml": colored_after_xml,
    }
    if before_native is not None and after_native is not None:
        try:
            _check_musescore(before_native, "The earlier MuseScore file")
            _check_musescore(after_native, "The later MuseScore file")
            extra = diff_scores(before_native, after_native, include_notation=False)
            result["audio"] = extra.audio_diff.to_dict() if extra.audio_diff is not None else None
            result["metadata"] = extra.meta_diff.to_dict() if extra.meta_diff is not None else None
        except Exception:  # noqa: BLE001 (optional native layer must never discard a valid notation diff)
            traceback.print_exc(file=sys.stderr)
    return result


def _conflict_key(item: dict[str, Any], seen: dict[str, int]) -> str:
    """Matches conflictKey + withUniqueKeys in src/lib/pulls/merge.ts."""
    layer = _text(item.get("layer")) or "notation"
    staff = _text(item.get("staff_id")) or ""
    measure = item.get("measure_number")
    location = _text(item.get("location")) or ""
    suffix = str(int(measure)) if str(measure).isdigit() else location
    base_key = f"{layer}:{staff}:{suffix}"
    n = seen.get(base_key, 0) + 1
    seen[base_key] = n
    return base_key if n == 1 else f"{base_key}#{n}"


def merge_files(
    base: Path,
    ours: Path,
    theirs: Path,
    output: Path,
    resolutions: dict[str, str] | None = None,
) -> dict[str, Any]:
    """3-way merge of three .mscz/.mscx files into `output`. With unresolved conflicts nothing is written."""
    from musicdiff.merge import merge_scores

    for path, name in ((base, "The common ancestor's score"), (ours, "The target's score"), (theirs, "The source's score")):
        _check_musescore(path, name)
    resolver = None
    if resolutions:
        seen: dict[str, int] = {}

        def _resolve(conflict: Any) -> str:
            key = _conflict_key(conflict.to_dict(), seen)
            choice = resolutions.get(key)
            return choice if choice in ("ours", "theirs", "base") else "fail"

        resolver = _resolve
    merged = merge_scores(base, ours, theirs, output, strategy="fail", resolver=resolver, write_on_conflict=False)
    unresolved = [c for c in merged.conflicts if getattr(c, "resolution", "unresolved") == "unresolved"]
    return {
        "engine": ENGINE_VERSION,
        "success": bool(merged.success) and output.exists(),
        "stats": {str(k): int(v) for k, v in (merged.stats or {}).items() if isinstance(v, (int, float))},
        "conflicts": [_conflict(c.to_dict()) for c in unresolved],
    }


def _text(value: Any) -> str | None:
    return None if value is None else _clip(str(value))


def _conflict(item: dict[str, Any]) -> dict[str, Any]:
    """Exactly the keys and types of the website's engineConflictSchema, whatever musicdiff returns."""
    measure = item.get("measure_number")
    return {
        "layer": _text(item.get("layer")) or "notation",
        "location": _text(item.get("location")) or "",
        "description": _text(item.get("description")) or "",
        "base_summary": _text(item.get("base_summary")),
        "ours_summary": _text(item.get("ours_summary")),
        "theirs_summary": _text(item.get("theirs_summary")),
        "staff_id": _text(item.get("staff_id")),
        "measure_number": int(measure) if str(measure).isdigit() else None,
        "resolution": _text(item.get("resolution")) or "unresolved",
    }
