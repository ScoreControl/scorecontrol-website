"""Diff and merge on local files, returning JSON-ready dicts. No HTTP or Storage here, so it is easy to test.

The diff runs vendored musicdiff on MusicXML/MXL (no MuseScore program needed), plus ScoreControl's
MuseScore audio and metadata layers when native .mscz/.mscx inputs are supplied. The merge runs
ScoreControl's measure-level 3-way merge on .mscz/.mscx files, which only unzips and edits XML.
"""

from __future__ import annotations

import re
import sys
import traceback
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

_VENDOR_DIR = str(Path(__file__).resolve().parent / "_vendor")
if _VENDOR_DIR not in sys.path:
    sys.path.insert(0, _VENDOR_DIR)

ENGINE_VERSION = "scorecontrol-engine-vendored@26ee46e"

# The location header musicdiff's text output puts before each change, e.g. "@@ measure 3b, staff 2, beat 1.5 @@".
# Mirrors LOC_PATTERN in musicdiff/visualization.py at the pinned commit; tests fail if the format changes.
_LOCATION = re.compile(r"^@@ measure (\d+)(\w*), staff (\d+), beat ([^@]+?) @@$")
_CHANGE = re.compile(r"^([+-])\((\w[^)]*)\) ?(.*)$")
MAX_CHANGES = 500
MAX_TEXT = 300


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


def _expression_text(obj: Any) -> str | None:
    """Extract clean display text for a music21 dynamic, tempo, or text expression."""
    if obj is None:
        return None
    for attr in ("value", "content", "text"):
        val = getattr(obj, attr, None)
        if isinstance(val, str) and val.strip():
            return _clip(val.strip())
    return None


def _voice_id(obj: Any) -> str | None:
    if obj is None:
        return None
    active_site = getattr(obj, "activeSite", None)
    if active_site is not None and active_site.__class__.__name__ == "Voice":
        vid = getattr(active_site, "id", None)
        if vid is not None:
            return str(vid)
    return None


def _enrich_changes_from_ops(changes: list[dict[str, Any]], ops: list[Any]) -> list[dict[str, Any]]:
    """Attach structured op_list metadata (whole_measure, chord note indexes, voice, expression text)
    onto parsed changes without changing the existing change schema contract."""
    if not ops or not changes:
        return changes

    whole_bars_before: set[str] = set()
    whole_bars_after: set[str] = set()
    op_hints: dict[tuple[str | None, str | None], list[dict[str, Any]]] = {}

    for op in ops:
        name = str(getattr(op, "name", "") or "").lower()
        try:
            o1, o2 = op.get_m21_objs()
        except Exception:  # noqa: BLE001
            continue
        m1 = str(getattr(o1, "measureNumber", "")) if o1 is not None and getattr(o1, "measureNumber", None) is not None else None
        m2 = str(getattr(o2, "measureNumber", "")) if o2 is not None and getattr(o2, "measureNumber", None) is not None else None

        if name == "delbar" and m1:
            whole_bars_before.add(m1)
        elif name == "insbar" and m2:
            whole_bars_after.add(m2)

        idx = getattr(op, "indexes", None)
        idx_before: int | None = None
        idx_after: int | None = None
        if isinstance(idx, tuple) and len(idx) == 2:
            idx_before = idx[0] if isinstance(idx[0], int) else None
            idx_after = idx[1] if isinstance(idx[1], int) else None
        elif isinstance(idx, int):
            if o1 is not None and o2 is None:
                idx_before = idx
            elif o2 is not None and o1 is None:
                idx_after = idx

        hint = {
            "whole_measure": name in ("insbar", "delbar"),
            "note_index_before": idx_before,
            "note_index_after": idx_after,
            "voice": _voice_id(o2) or _voice_id(o1),
            "expression_before": _expression_text(o1),
            "expression_after": _expression_text(o2),
        }
        if any(v is not None and v is not False for v in hint.values()):
            key_m = m2 or m1
            beat_val = getattr(o2 or o1, "beat", None)
            beat_str = f"{float(beat_val):g}" if beat_val is not None else None
            op_hints.setdefault((key_m, beat_str), []).append(hint)
            if beat_str is not None:
                op_hints.setdefault((key_m, None), []).append(hint)

    enriched: list[dict[str, Any]] = []
    for c in changes:
        item = dict(c)
        m = item.get("measure")
        b = item.get("beat")
        if m and ((item.get("before") and not item.get("after") and m in whole_bars_before)
                  or (item.get("after") and not item.get("before") and m in whole_bars_after)):
            item["whole_measure"] = True
        hints = op_hints.get((m, b)) or op_hints.get((m, None))
        if hints:
            h = hints[0]
            if h["whole_measure"]:
                item["whole_measure"] = True
            if h["note_index_before"] is not None:
                item["note_index_before"] = h["note_index_before"]
            if h["note_index_after"] is not None:
                item["note_index_after"] = h["note_index_after"]
            if h["voice"] is not None:
                item["voice"] = h["voice"]
            if h["expression_before"] is not None:
                item["expression_before"] = h["expression_before"]
            if h["expression_after"] is not None:
                item["expression_after"] = h["expression_after"]
        enriched.append(item)
    return enriched


def _diff_notation(before: Path, after: Path) -> tuple[int, list[Any], str]:
    """Run notation-level diffing through vendored musicdiff (including glissando & instrument tracking)."""
    import converter21
    import music21 as m21
    from musicdiff import AnnScore, Comparison, DetailLevel, Visualization, _getScoreLists

    converter21.register()
    sc_obj1 = m21.converter.parse(before, forceSource=True)
    sc_obj2 = m21.converter.parse(after, forceSource=True)
    score_list1, score_list2 = _getScoreLists(sc_obj1, sc_obj2)  # type: ignore[arg-type]

    notation_cost = 0
    all_ops: list[Any] = []
    text_parts: list[str] = []
    name1, name2 = str(before), str(after)
    for sc1, sc2 in zip(score_list1, score_list2):
        ann1 = AnnScore(sc1, DetailLevel.Default)
        ann2 = AnnScore(sc2, DetailLevel.Default)
        ops, cost = Comparison.annotated_scores_diff(ann1, ann2)
        notation_cost += cost
        all_ops.extend(ops)
        txt = Visualization.get_text_output(sc1, sc2, ops, score1Name=name1, score2Name=name2)
        if txt:
            text_parts.append(txt)

    return notation_cost, all_ops, "\n".join(text_parts)


def diff_files(before: Path, after: Path, before_native: Path | None = None, after_native: Path | None = None) -> dict[str, Any]:
    """Notation changes between two MusicXML/MXL files, enriched with op_list metadata plus optional audio/metadata."""
    _check_musicxml(before, "The earlier version")
    _check_musicxml(after, "The later version")
    try:
        notation_cost, notation_ops, notation_text = _diff_notation(before, after)
    except _music21_errors() as error:
        raise UnreadableScore(f"The score couldn't be read ({error}).") from error
    changes = _enrich_changes_from_ops(
        parse_changes(notation_text),
        notation_ops,
    )
    result: dict[str, Any] = {
        "engine": ENGINE_VERSION,
        "cost": int(notation_cost or 0),
        "truncated": len(changes) > MAX_CHANGES,
        "changes": changes[:MAX_CHANGES],
        "audio": None,
        "metadata": None,
    }
    if before_native is not None and after_native is not None:
        try:
            from .musescore import (
                MUSESCORE_EXTENSIONS,
                MuseScoreArchive,
                diff_audio_settings,
                diff_musescore_metadata,
            )

            _check_musescore(before_native, "The earlier MuseScore file")
            _check_musescore(after_native, "The later MuseScore file")
            arch1 = MuseScoreArchive.load(before_native) if before_native.suffix.lower() in MUSESCORE_EXTENSIONS else None
            arch2 = MuseScoreArchive.load(after_native) if after_native.suffix.lower() in MUSESCORE_EXTENSIONS else None
            audio_diff = diff_audio_settings(arch1 or before_native, arch2 or after_native)
            meta_diff = diff_musescore_metadata(arch1 or before_native, arch2 or after_native)
            result["audio"] = audio_diff.to_dict() if audio_diff is not None else None
            result["metadata"] = meta_diff.to_dict() if meta_diff is not None else None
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
    from .merge import merge_scores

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
