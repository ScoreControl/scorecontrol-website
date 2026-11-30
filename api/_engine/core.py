"""Diff and merge on local files, returning JSON-ready dicts. No HTTP or Storage here, so it is easy to test.

The diff runs musicdiff on MusicXML (no MuseScore program needed), plus the MuseScore audio and metadata
layers when both inputs are .mscz files. The merge runs musicdiff's measure-level 3-way merge on .mscz
files, which only unzips and edits XML.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

ENGINE_VERSION = "musicdiff-new-library@26ee46e"

# The location header musicdiff's text output puts before each change, e.g. "@@ measure 3b, staff 2, beat 1.5 @@".
# Mirrors LOC_PATTERN in musicdiff/visualization.py at the pinned commit; tests fail if the format changes.
_LOCATION = re.compile(r"^@@ measure (\d+)(\w*), staff (\d+), beat ([^@]+?) @@$")
_CHANGE = re.compile(r"^([+-])\((\w[^)]*)\) ?(.*)$")
MAX_CHANGES = 500
MAX_TEXT = 300


def _clip(text: str) -> str:
    return text if len(text) <= MAX_TEXT else text[: MAX_TEXT - 1] + "…"


def parse_changes(text: str) -> list[dict[str, Any]]:
    """Turns musicdiff's text output into a list of changes with their location.

    Each change is {measure, staff, beat, kind, before, after}: measure is a string (it can carry a suffix,
    "3b"), staff is 1-based (0 means score-level, such as metadata), and kind is the object type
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
    return changes


def diff_files(before: Path, after: Path, before_native: Path | None = None, after_native: Path | None = None) -> dict[str, Any]:
    """Notation changes between two MusicXML files, plus audio and metadata changes when both .mscz exist."""
    from musicdiff import diff_scores

    notation = diff_scores(before, after, include_audio=False, include_meta=False)
    changes = parse_changes(notation.notation_text)
    result: dict[str, Any] = {
        "engine": ENGINE_VERSION,
        "cost": int(notation.notation_cost or 0),
        "truncated": len(changes) > MAX_CHANGES,
        "changes": changes[:MAX_CHANGES],
        "audio": None,
        "metadata": None,
    }
    if before_native is not None and after_native is not None:
        extra = diff_scores(before_native, after_native, include_notation=False)
        result["audio"] = extra.audio_diff.to_dict() if extra.audio_diff is not None else None
        result["metadata"] = extra.meta_diff.to_dict() if extra.meta_diff is not None else None
    return result


def merge_files(base: Path, ours: Path, theirs: Path, output: Path) -> dict[str, Any]:
    """3-way merge of three .mscz files into `output`. With conflicts nothing is written."""
    from musicdiff.merge import merge_scores

    merged = merge_scores(base, ours, theirs, output, strategy="fail", write_on_conflict=False)
    return {
        "engine": ENGINE_VERSION,
        "success": bool(merged.success) and output.exists(),
        "stats": {str(k): int(v) for k, v in (merged.stats or {}).items() if isinstance(v, (int, float))},
        "conflicts": [_conflict(c.to_dict()) for c in merged.conflicts],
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
