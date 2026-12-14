# ------------------------------------------------------------------------------
# Purpose:       Measure-level and voice-level 3-way XML merge and 2-way
#                cherry-pick on MuseScore .mscx trees with cross-staff bar
#                alignment, mid-piece signature preservation, pickup bar
#                support, and cross-measure spanner validation & repair.
# ------------------------------------------------------------------------------
"""Pure-Python 3-way XML merger for MuseScore `.mscx` score trees."""

from __future__ import annotations

import copy
import difflib
import hashlib
import xml.etree.ElementTree as ET
from typing import Callable, Dict, List, Optional, Sequence, Tuple

from .models import MergeConflict


ResolverFn = Callable[[MergeConflict], str]  # returns "ours", "theirs", or "base"

# Leading directives inside voice 1 that represent measure-level musical context
# rather than rhythmic note/rest content.
_HEADER_DIRECTIVE_TAGS = ("Clef", "KeySig", "TimeSig")
_RHYTHMIC_TAGS = frozenset({"Chord", "Rest", "Tuplet", "location", "Spanner", "Dynamic", "Tempo", "Harmony"})


def _canonical_xml_hash(el: ET.Element) -> str:
    """Produces a deterministic whitespace-normalized hash for an XML element."""
    parts: List[str] = []

    def _walk(node: ET.Element) -> None:
        attrs = sorted(node.attrib.items())
        parts.append(f"<{node.tag}")
        for k, v in attrs:
            parts.append(f" {k}={v!r}")
        parts.append(">")
        if node.text and node.text.strip():
            parts.append(node.text.strip())
        for child in node:
            _walk(child)
        parts.append(f"</{node.tag}>")

    _walk(el)
    return hashlib.sha256("".join(parts).encode("utf-8")).hexdigest()


def _canonical_seq_hash(elements: Sequence[ET.Element]) -> str:
    """Deterministic hash for a sequence of XML elements."""
    h = hashlib.sha256()
    for el in elements:
        h.update(_canonical_xml_hash(el).encode("ascii"))
        h.update(b"\n")
    return h.hexdigest()


def _summarize_measure(measure: Optional[ET.Element]) -> str:
    """Returns a concise summary of a `<Measure>` element for conflict reporting."""
    if measure is None:
        return "(deleted)"
    voices = measure.findall("voice")
    chord_count = sum(len(v.findall("Chord")) for v in voices)
    rest_count = sum(len(v.findall("Rest")) for v in voices)
    spanners = [
        sp.get("type", "Spanner")
        for v in voices
        for sp in v.findall(".//Spanner")
    ]
    sp_str = f", spanners={spanners}" if spanners else ""
    len_attr = measure.get("len")
    len_str = f" [len={len_attr}]" if len_attr else ""
    return f"{len(voices)} voice(s), {chord_count} chord(s), {rest_count} rest(s){len_str}{sp_str}"


def _summarize_voice(voice: Optional[ET.Element]) -> str:
    """Returns a concise summary of a `<voice>` element for conflict reporting."""
    if voice is None:
        return "(deleted)"
    chords = voice.findall("Chord")
    rests = voice.findall("Rest")
    pitches = [
        n.findtext("pitch")
        for ch in chords
        for n in ch.findall("Note")
        if n.findtext("pitch") is not None
    ]
    pitch_str = f", pitches=[{','.join(pitches[:8])}{'...' if len(pitches) > 8 else ''}]" if pitches else ""
    return f"{len(chords)} chord(s), {len(rests)} rest(s){pitch_str}"


def _resolve_conflict(
    conflict: MergeConflict,
    strategy: str,
    resolver: Optional[ResolverFn],
) -> str:
    if resolver is not None:
        choice = resolver(conflict)
        if choice in ("ours", "theirs", "base"):
            conflict.resolution = choice
            return choice
    if strategy in ("ours", "theirs", "base"):
        conflict.resolution = strategy
        return strategy
    conflict.resolution = "unresolved"
    return "ours"  # placeholder for in-memory tree; caller checks unresolved_conflicts


def _split_voice_header_and_body(
    voice: ET.Element,
) -> Tuple[Dict[str, ET.Element], List[ET.Element]]:
    """Splits leading Clef/KeySig/TimeSig directives from rhythmic body elements in voice 1."""
    headers: Dict[str, ET.Element] = {}
    body: List[ET.Element] = []
    in_header = True
    for child in list(voice):
        if in_header and child.tag in _HEADER_DIRECTIVE_TAGS and child.tag not in headers:
            headers[child.tag] = child
        else:
            if child.tag in _RHYTHMIC_TAGS or child.tag not in _HEADER_DIRECTIVE_TAGS:
                in_header = False
            body.append(child)
    return headers, body


def _rebuild_voice(
    headers: Dict[str, ET.Element], body: Sequence[ET.Element]
) -> ET.Element:
    """Rebuilds a `<voice>` element with directives in canonical MuseScore order."""
    v = ET.Element("voice")
    for tag in _HEADER_DIRECTIVE_TAGS:
        if tag in headers:
            v.append(copy.deepcopy(headers[tag]))
    for child in body:
        v.append(copy.deepcopy(child))
    return v


def _merge_measure_3way(
    base_m: ET.Element,
    ours_m: ET.Element,
    theirs_m: ET.Element,
    *,
    staff_id: str,
    measure_number: int,
    strategy: str,
    resolver: Optional[ResolverFn],
    conflicts: List[MergeConflict],
    stats: Dict[str, int],
) -> ET.Element:
    """Structured intra-measure 3-way merge.

    Independently merges:
      1. `<Measure>` attributes (such as `len` for pickup/anacrusis bars).
      2. Direct non-`<voice>` child tags (such as `<irregular>`, repeats, breaks).
      3. Leading measure directives (`<Clef>`, `<KeySig>`, `<TimeSig>`) in voice 1.
      4. Each `<voice>` track (voice 1..4) independently so edits to voice 1 and
         voice 2 in the same measure merge cleanly without false conflicts.
    """
    merged_m = ET.Element("Measure")

    # 1. Merge <Measure> attributes (e.g., len="1/4" on pickup bars).
    all_attrs = sorted(set(base_m.attrib) | set(ours_m.attrib) | set(theirs_m.attrib))
    for attr in all_attrs:
        bv = base_m.attrib.get(attr)
        ov = ours_m.attrib.get(attr)
        tv = theirs_m.attrib.get(attr)
        if ov == tv:
            if ov is not None:
                merged_m.attrib[attr] = ov
        elif ov == bv:
            if tv is not None:
                merged_m.attrib[attr] = tv
        elif tv == bv:
            if ov is not None:
                merged_m.attrib[attr] = ov
        else:
            conflict = MergeConflict(
                layer="notation",
                location=f"staff {staff_id}, measure {measure_number}",
                description=(
                    f"Conflicting measure attribute '{attr}' in staff {staff_id}, "
                    f"measure {measure_number}"
                ),
                base_summary=repr(bv),
                ours_summary=repr(ov),
                theirs_summary=repr(tv),
                staff_id=staff_id,
                measure_number=measure_number,
            )
            choice = _resolve_conflict(conflict, strategy, resolver)
            conflicts.append(conflict)
            chosen = ov if choice == "ours" else (tv if choice == "theirs" else bv)
            if chosen is not None:
                merged_m.attrib[attr] = chosen

    # 2. Merge direct non-<voice> children (e.g., <irregular>, <LayoutBreak>, <Marker>).
    def _non_voice_map(m: ET.Element) -> Tuple[List[str], Dict[str, List[ET.Element]]]:
        order: List[str] = []
        grouped: Dict[str, List[ET.Element]] = {}
        for ch in m:
            if ch.tag == "voice":
                continue
            if ch.tag not in grouped:
                order.append(ch.tag)
                grouped[ch.tag] = []
            grouped[ch.tag].append(ch)
        return order, grouped

    b_ord, b_nv = _non_voice_map(base_m)
    o_ord, o_nv = _non_voice_map(ours_m)
    t_ord, t_nv = _non_voice_map(theirs_m)

    nv_tags: List[str] = []
    for tag in b_ord + o_ord + t_ord:
        if tag not in nv_tags:
            nv_tags.append(tag)

    for tag in nv_tags:
        bl = b_nv.get(tag, [])
        ol = o_nv.get(tag, [])
        tl = t_nv.get(tag, [])
        bh = _canonical_seq_hash(bl)
        oh = _canonical_seq_hash(ol)
        th = _canonical_seq_hash(tl)
        if oh == th:
            chosen_list = ol
        elif oh == bh:
            chosen_list = tl
        elif th == bh:
            chosen_list = ol
        else:
            conflict = MergeConflict(
                layer="notation",
                location=f"staff {staff_id}, measure {measure_number}",
                description=(
                    f"Conflicting measure element <{tag}> in staff {staff_id}, "
                    f"measure {measure_number}"
                ),
                base_summary=_summarize_measure(base_m),
                ours_summary=_summarize_measure(ours_m),
                theirs_summary=_summarize_measure(theirs_m),
                staff_id=staff_id,
                measure_number=measure_number,
            )
            choice = _resolve_conflict(conflict, strategy, resolver)
            conflicts.append(conflict)
            chosen_list = ol if choice == "ours" else (tl if choice == "theirs" else bl)
        for el in chosen_list:
            merged_m.append(copy.deepcopy(el))

    # 3. Merge <voice> elements independently.
    b_voices = base_m.findall("voice")
    o_voices = ours_m.findall("voice")
    t_voices = theirs_m.findall("voice")
    max_voices = max(len(b_voices), len(o_voices), len(t_voices))

    any_ours = False
    any_theirs = False

    for v_idx in range(max_voices):
        bv = b_voices[v_idx] if v_idx < len(b_voices) else None
        ov = o_voices[v_idx] if v_idx < len(o_voices) else None
        tv = t_voices[v_idx] if v_idx < len(t_voices) else None

        bh = _canonical_xml_hash(bv) if bv is not None else None
        oh = _canonical_xml_hash(ov) if ov is not None else None
        th = _canonical_xml_hash(tv) if tv is not None else None

        if oh == th:
            if ov is not None:
                merged_m.append(copy.deepcopy(ov))
            continue
        if oh == bh:
            if tv is not None:
                merged_m.append(copy.deepcopy(tv))
            any_theirs = True
            continue
        if th == bh:
            if ov is not None:
                merged_m.append(copy.deepcopy(ov))
            any_ours = True
            continue

        # Voice 1 (index 0): merge leading directives (Clef/KeySig/TimeSig) separately from body.
        if v_idx == 0 and bv is not None and ov is not None and tv is not None:
            b_hdr, b_body = _split_voice_header_and_body(bv)
            o_hdr, o_body = _split_voice_header_and_body(ov)
            t_hdr, t_body = _split_voice_header_and_body(tv)

            merged_hdr: Dict[str, ET.Element] = {}
            for d_tag in _HEADER_DIRECTIVE_TAGS:
                bd, od, td = b_hdr.get(d_tag), o_hdr.get(d_tag), t_hdr.get(d_tag)
                bdh = _canonical_xml_hash(bd) if bd is not None else None
                odh = _canonical_xml_hash(od) if od is not None else None
                tdh = _canonical_xml_hash(td) if td is not None else None
                if odh == tdh:
                    if od is not None:
                        merged_hdr[d_tag] = od
                elif odh == bdh:
                    if td is not None:
                        merged_hdr[d_tag] = td
                    any_theirs = True
                elif tdh == bdh:
                    if od is not None:
                        merged_hdr[d_tag] = od
                    any_ours = True
                else:
                    conflict = MergeConflict(
                        layer="notation",
                        location=f"staff {staff_id}, measure {measure_number}",
                        description=(
                            f"Conflicting {d_tag} change in staff {staff_id}, "
                            f"measure {measure_number}"
                        ),
                        base_summary=ET.tostring(bd, encoding="unicode") if bd is not None else "(none)",
                        ours_summary=ET.tostring(od, encoding="unicode") if od is not None else "(none)",
                        theirs_summary=ET.tostring(td, encoding="unicode") if td is not None else "(none)",
                        staff_id=staff_id,
                        measure_number=measure_number,
                    )
                    choice = _resolve_conflict(conflict, strategy, resolver)
                    conflicts.append(conflict)
                    chosen_d = od if choice == "ours" else (td if choice == "theirs" else bd)
                    if chosen_d is not None:
                        merged_hdr[d_tag] = chosen_d

            b_body_h = _canonical_seq_hash(b_body)
            o_body_h = _canonical_seq_hash(o_body)
            t_body_h = _canonical_seq_hash(t_body)

            if o_body_h == t_body_h:
                chosen_body = o_body
            elif o_body_h == b_body_h:
                chosen_body = t_body
                any_theirs = True
            elif t_body_h == b_body_h:
                chosen_body = o_body
                any_ours = True
            else:
                conflict = MergeConflict(
                    layer="notation",
                    location=f"staff {staff_id}, measure {measure_number}",
                    description=(
                        f"Conflicting edits in staff {staff_id}, measure {measure_number} "
                        f"(voice 1)"
                    ),
                    base_summary=_summarize_measure(base_m) if max_voices == 1 else _summarize_voice(bv),
                    ours_summary=_summarize_measure(ours_m) if max_voices == 1 else _summarize_voice(ov),
                    theirs_summary=_summarize_measure(theirs_m) if max_voices == 1 else _summarize_voice(tv),
                    staff_id=staff_id,
                    measure_number=measure_number,
                )
                choice = _resolve_conflict(conflict, strategy, resolver)
                conflicts.append(conflict)
                chosen_body = o_body if choice == "ours" else (t_body if choice == "theirs" else b_body)

            merged_m.append(_rebuild_voice(merged_hdr, chosen_body))
            continue

        # Same voice modified/added/deleted differently on both sides -> conflict.
        conflict = MergeConflict(
            layer="notation",
            location=f"staff {staff_id}, measure {measure_number}",
            description=(
                f"Conflicting edits in staff {staff_id}, measure {measure_number} "
                f"(voice {v_idx + 1})"
            ),
            base_summary=_summarize_voice(bv),
            ours_summary=_summarize_voice(ov),
            theirs_summary=_summarize_voice(tv),
            staff_id=staff_id,
            measure_number=measure_number,
        )
        choice = _resolve_conflict(conflict, strategy, resolver)
        conflicts.append(conflict)
        chosen_v = ov if choice == "ours" else (tv if choice == "theirs" else bv)
        if chosen_v is not None:
            merged_m.append(copy.deepcopy(chosen_v))

    if any_ours and any_theirs:
        stats["measures_voice_merged"] = stats.get("measures_voice_merged", 0) + 1
    elif any_ours:
        stats["measures_from_ours"] = stats.get("measures_from_ours", 0) + 1
    elif any_theirs:
        stats["measures_from_theirs"] = stats.get("measures_from_theirs", 0) + 1
    else:
        stats["measures_unchanged"] = stats.get("measures_unchanged", 0) + 1

    return merged_m


def _measure_similarity(a: ET.Element, b: ET.Element) -> float:
    """Returns a similarity score in [0.0, 2.0] between two `<Measure>` elements."""
    if _canonical_xml_hash(a) == _canonical_xml_hash(b):
        return 2.0

    # Compare voices and leading directives so edited bars align with their origin
    # rather than being treated as unrelated delete+insert pairs.
    score = 0.0
    if a.get("len") == b.get("len"):
        score += 0.15

    a_voices = a.findall("voice")
    b_voices = b.findall("voice")
    if a_voices and b_voices:
        common_v = min(len(a_voices), len(b_voices))
        matched_v = sum(
            1
            for k in range(common_v)
            if _canonical_xml_hash(a_voices[k]) == _canonical_xml_hash(b_voices[k])
        )
        if matched_v > 0:
            score += 1.2 * (matched_v / max(len(a_voices), len(b_voices)))

        # Check whether voice 1 rhythmic body matches even if leading Clef/KeySig/TimeSig moved
        # (e.g. when a pickup bar was inserted before Measure 1).
        _, a_body = _split_voice_header_and_body(a_voices[0])
        _, b_body = _split_voice_header_and_body(b_voices[0])
        if a_body and _canonical_seq_hash(a_body) == _canonical_seq_hash(b_body):
            score += 1.25

    return min(1.9, score)


def _align_columns_dp(
    base_cols: List[List[ET.Element]],
    target_cols: List[List[ET.Element]],
) -> Tuple[Dict[int, List[int]], Dict[int, Tuple[str, Optional[int]]]]:
    """Optimal column alignment between base and target multi-staff measure columns.

    Returns:
      - inserts: mapping `base_idx -> list of target_idx` inserted before `base_idx`
                 (with `len(base_cols)` for tail insertions)
      - edits:   mapping `base_idx -> ("equal"|"replace"|"delete", target_idx_or_None)`
    """
    n = len(base_cols)
    m = len(target_cols)
    if n == 0:
        return ({0: list(range(m))} if m else {}), {}
    if m == 0:
        return {}, {i: ("delete", None) for i in range(n)}

    n_staves = max(1, len(base_cols[0]))
    gap_penalty = -0.5 * n_staves
    # Small baseline preference for pairing rather than delete+insert on equal-length spans
    # when two measures are both non-pickup or same structural kind.
    base_sub_bonus = 0.05 * n_staves

    def _col_score(i: int, j: int) -> float:
        b_col = base_cols[i]
        t_col = target_cols[j]
        total = 0.0
        for bm, tm in zip(b_col, t_col):
            total += _measure_similarity(bm, tm)
        # Penalize pairing a pickup bar (irregular / len attr) with a regular bar
        b_irreg = b_col[0].get("len") is not None or b_col[0].find("irregular") is not None
        t_irreg = t_col[0].get("len") is not None or t_col[0].find("irregular") is not None
        if b_irreg != t_irreg:
            total -= 0.75 * n_staves
        return total + base_sub_bonus

    # DP table: dp[i][j] = best score aligning base[:i] with target[:j]
    # backtrack: 0 = diag (match/replace), 1 = up (delete base[i-1]), 2 = left (insert target[j-1])
    dp = [[0.0] * (m + 1) for _ in range(n + 1)]
    bt = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        dp[i][0] = i * gap_penalty
        bt[i][0] = 1
    for j in range(1, m + 1):
        dp[0][j] = j * gap_penalty
        bt[0][j] = 2

    for i in range(1, n + 1):
        row_dp = dp[i]
        prev_dp = dp[i - 1]
        row_bt = bt[i]
        for j in range(1, m + 1):
            diag = prev_dp[j - 1] + _col_score(i - 1, j - 1)
            up = prev_dp[j] + gap_penalty
            left = row_dp[j - 1] + gap_penalty
            if diag >= up and diag >= left:
                row_dp[j] = diag
                row_bt[j] = 0
            elif up >= left:
                row_dp[j] = up
                row_bt[j] = 1
            else:
                row_dp[j] = left
                row_bt[j] = 2

    # Reconstruct operations from (n, m) back to (0, 0).
    ops: List[Tuple[str, Optional[int], Optional[int]]] = []
    i, j = n, m
    while i > 0 or j > 0:
        move = bt[i][j]
        if move == 0:
            ops.append(("pair", i - 1, j - 1))
            i -= 1
            j -= 1
        elif move == 1:
            ops.append(("delete", i - 1, None))
            i -= 1
        else:
            ops.append(("insert", None, j - 1))
            j -= 1
    ops.reverse()

    inserts: Dict[int, List[int]] = {}
    edits: Dict[int, Tuple[str, Optional[int]]] = {}
    next_base_idx = 0
    for kind, bi, tj in ops:
        if kind == "insert":
            assert tj is not None
            inserts.setdefault(next_base_idx, []).append(tj)
        elif kind == "delete":
            assert bi is not None
            edits[bi] = ("delete", None)
            next_base_idx = bi + 1
        else:
            assert bi is not None and tj is not None
            same = all(
                _canonical_xml_hash(bm) == _canonical_xml_hash(tm)
                for bm, tm in zip(base_cols[bi], target_cols[tj])
            )
            edits[bi] = ("equal" if same else "replace", tj)
            next_base_idx = bi + 1
    return inserts, edits


def _align_measure_columns(
    base_cols: List[List[ET.Element]],
    target_cols: List[List[ET.Element]],
) -> Tuple[Dict[int, List[int]], Dict[int, Tuple[str, Optional[int]]]]:
    """Fast hybrid score-wide alignment: exact column anchors via SequenceMatcher + DP on changed spans."""
    b_hashes = [tuple(_canonical_xml_hash(m) for m in col) for col in base_cols]
    t_hashes = [tuple(_canonical_xml_hash(m) for m in col) for col in target_cols]

    inserts: Dict[int, List[int]] = {}
    edits: Dict[int, Tuple[str, Optional[int]]] = {}

    sm = difflib.SequenceMatcher(None, b_hashes, t_hashes, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for bi, tj in zip(range(i1, i2), range(j1, j2)):
                edits[bi] = ("equal", tj)
        elif tag == "insert":
            inserts.setdefault(i1, []).extend(range(j1, j2))
        elif tag == "delete":
            for bi in range(i1, i2):
                edits[bi] = ("delete", None)
        elif tag == "replace":
            sub_b = base_cols[i1:i2]
            sub_t = target_cols[j1:j2]
            # Use DP when span is reasonably sized; fall back to positional for huge spans.
            if len(sub_b) * len(sub_t) <= 40_000:
                sub_ins, sub_edits = _align_columns_dp(sub_b, sub_t)
                for rel_pos, rel_tjs in sub_ins.items():
                    inserts.setdefault(i1 + rel_pos, []).extend(j1 + rt for rt in rel_tjs)
                for rel_bi, (op, rel_tj) in sub_edits.items():
                    edits[i1 + rel_bi] = (op, (j1 + rel_tj) if rel_tj is not None else None)
            else:
                common = min(i2 - i1, j2 - j1)
                for k in range(common):
                    edits[i1 + k] = ("replace", j1 + k)
                for bi in range(i1 + common, i2):
                    edits[bi] = ("delete", None)
                if j2 - j1 > common:
                    inserts.setdefault(i2, []).extend(range(j1 + common, j2))

    return inserts, edits


def _merge_sequence_3way(
    base_items: List[ET.Element],
    ours_items: List[ET.Element],
    theirs_items: List[ET.Element],
    staff_id: str,
    strategy: str,
    resolver: Optional[ResolverFn],
    conflicts: List[MergeConflict],
    stats: Dict[str, int],
    *,
    o_alignment: Optional[Tuple[Dict[int, List[int]], Dict[int, Tuple[str, Optional[int]]]]] = None,
    t_alignment: Optional[Tuple[Dict[int, List[int]], Dict[int, Tuple[str, Optional[int]]]]] = None,
) -> List[ET.Element]:
    """Performs a 3-way merge of `<Measure>` sequences for a single `<Staff>`.

    Uses shared cross-staff column alignment when provided (so insertions and
    deletions stay synchronized across all staves), falling back to single-staff
    hybrid SequenceMatcher+DP alignment. Performs structured voice-level and
    directive-level merging whenever both sides modify the same measure.
    """
    if o_alignment is None:
        o_ins_idx, o_edits_idx = _align_measure_columns(
            [[m] for m in base_items], [[m] for m in ours_items]
        )
    else:
        o_ins_idx, o_edits_idx = o_alignment

    if t_alignment is None:
        t_ins_idx, t_edits_idx = _align_measure_columns(
            [[m] for m in base_items], [[m] for m in theirs_items]
        )
    else:
        t_ins_idx, t_edits_idx = t_alignment

    merged: List[ET.Element] = []

    def _handle_insertion(pos: int) -> None:
        oi = [ours_items[j] for j in o_ins_idx.get(pos, [])]
        ti = [theirs_items[j] for j in t_ins_idx.get(pos, [])]
        if not oi and not ti:
            return
        if oi and not ti:
            merged.extend(copy.deepcopy(m) for m in oi)
            stats["measures_from_ours"] = stats.get("measures_from_ours", 0) + len(oi)
            return
        if ti and not oi:
            merged.extend(copy.deepcopy(m) for m in ti)
            stats["measures_from_theirs"] = stats.get("measures_from_theirs", 0) + len(ti)
            return
        # Both sides inserted at the same position
        if [_canonical_xml_hash(m) for m in oi] == [_canonical_xml_hash(m) for m in ti]:
            merged.extend(copy.deepcopy(m) for m in oi)
            stats["measures_unchanged"] = stats.get("measures_unchanged", 0) + len(oi)
            return

        conflict = MergeConflict(
            layer="notation",
            location=f"staff {staff_id}, before measure {pos + 1}",
            description=(
                f"Both sides inserted different measure(s) before measure {pos + 1} "
                f"(ours: {len(oi)}, theirs: {len(ti)})"
            ),
            ours_summary=f"{len(oi)} inserted measure(s)",
            theirs_summary=f"{len(ti)} inserted measure(s)",
            staff_id=staff_id,
            measure_number=pos + 1,
        )
        choice = _resolve_conflict(conflict, strategy, resolver)
        conflicts.append(conflict)
        if choice == "theirs":
            merged.extend(copy.deepcopy(m) for m in ti)
        elif choice == "ours":
            merged.extend(copy.deepcopy(m) for m in oi)
        # choice == "base" drops both insertions

    for bi, base_m in enumerate(base_items):
        _handle_insertion(bi)

        o_op_raw, o_idx = o_edits_idx.get(bi, ("equal", bi if bi < len(ours_items) else None))
        t_op_raw, t_idx = t_edits_idx.get(bi, ("equal", bi if bi < len(theirs_items) else None))
        o_el = ours_items[o_idx] if o_idx is not None else None
        t_el = theirs_items[t_idx] if t_idx is not None else None

        # Refine op per-staff: a column-level "replace" may be untouched ("equal") on THIS staff.
        base_h = _canonical_xml_hash(base_m)
        o_h = _canonical_xml_hash(o_el) if o_el is not None else None
        t_h = _canonical_xml_hash(t_el) if t_el is not None else None

        o_op = "delete" if o_el is None else ("equal" if o_h == base_h else o_op_raw)
        t_op = "delete" if t_el is None else ("equal" if t_h == base_h else t_op_raw)

        if o_op == "equal" and t_op == "equal":
            merged.append(copy.deepcopy(base_m))
            stats["measures_unchanged"] = stats.get("measures_unchanged", 0) + 1
        elif o_op != "equal" and t_op == "equal":
            if o_el is not None:
                merged.append(copy.deepcopy(o_el))
            stats["measures_from_ours"] = stats.get("measures_from_ours", 0) + 1
        elif o_op == "equal" and t_op != "equal":
            if t_el is not None:
                merged.append(copy.deepcopy(t_el))
            stats["measures_from_theirs"] = stats.get("measures_from_theirs", 0) + 1
        else:
            # Both sides modified or deleted this measure
            if o_h == t_h:
                if o_el is not None:
                    merged.append(copy.deepcopy(o_el))
                stats["measures_unchanged"] = stats.get("measures_unchanged", 0) + 1
            elif o_el is not None and t_el is not None:
                merged.append(
                    _merge_measure_3way(
                        base_m,
                        o_el,
                        t_el,
                        staff_id=staff_id,
                        measure_number=bi + 1,
                        strategy=strategy,
                        resolver=resolver,
                        conflicts=conflicts,
                        stats=stats,
                    )
                )
            else:
                conflict = MergeConflict(
                    layer="notation",
                    location=f"staff {staff_id}, measure {bi + 1}",
                    description=(
                        f"Conflicting edits in staff {staff_id}, measure {bi + 1} "
                        f"(ours: {o_op}, theirs: {t_op})"
                    ),
                    base_summary=_summarize_measure(base_m),
                    ours_summary=_summarize_measure(o_el),
                    theirs_summary=_summarize_measure(t_el),
                    staff_id=staff_id,
                    measure_number=bi + 1,
                )
                choice = _resolve_conflict(conflict, strategy, resolver)
                conflicts.append(conflict)
                chosen = o_el if choice == "ours" else (t_el if choice == "theirs" else base_m)
                if chosen is not None:
                    merged.append(copy.deepcopy(chosen))

    # Tail insertions after the last base measure
    _handle_insertion(len(base_items))
    return merged


def _build_whole_rest_measure(template: Optional[ET.Element] = None) -> ET.Element:
    """Creates a clean whole-measure rest `<Measure>`, copying pickup `len` if present."""
    m = ET.Element("Measure")
    if template is not None:
        if "len" in template.attrib:
            m.attrib["len"] = template.attrib["len"]
        irreg = template.find("irregular")
        if irreg is not None:
            m.append(copy.deepcopy(irreg))
    voice = ET.SubElement(m, "voice")
    if template is not None:
        t_voices = template.findall("voice")
        if t_voices:
            hdr, _ = _split_voice_header_and_body(t_voices[0])
            for tag in ("KeySig", "TimeSig"):
                if tag in hdr:
                    voice.append(copy.deepcopy(hdr[tag]))
    rest = ET.SubElement(voice, "Rest")
    dur = ET.SubElement(rest, "durationType")
    dur.text = "measure"
    return m


def _realign_added_staff_to_timeline(
    added_staff: ET.Element,
    base_count: int,
    other_ins: Dict[int, List[int]],
    other_edits: Dict[int, Tuple[str, Optional[int]]],
    reference_measures: List[ET.Element],
) -> ET.Element:
    """Aligns a newly added staff to insertions/deletions made on the opposite branch."""
    added_measures = added_staff.findall("Measure")
    if len(added_measures) != base_count:
        return copy.deepcopy(added_staff)

    new_staff = copy.deepcopy(added_staff)
    for old_m in new_staff.findall("Measure"):
        new_staff.remove(old_m)

    ref_cursor = 0
    for bi in range(base_count):
        ins_list = other_ins.get(bi, [])
        for _ in ins_list:
            tpl = reference_measures[ref_cursor] if ref_cursor < len(reference_measures) else None
            new_staff.append(_build_whole_rest_measure(tpl))
            ref_cursor += 1
        op, _ = other_edits.get(bi, ("equal", bi))
        if op == "delete":
            continue
        new_staff.append(copy.deepcopy(added_measures[bi]))
        ref_cursor += 1

    for _ in other_ins.get(base_count, []):
        tpl = reference_measures[ref_cursor] if ref_cursor < len(reference_measures) else None
        new_staff.append(_build_whole_rest_measure(tpl))
        ref_cursor += 1

    return new_staff


def _synchronize_score_timesigs(staves: List[ET.Element]) -> None:
    """Ensures mid-piece `<TimeSig>` and pickup `len` attributes stay consistent across staves."""
    if len(staves) < 2:
        return
    staff_measures = [s.findall("Measure") for s in staves]
    min_len = min(len(ms) for ms in staff_measures)
    for idx in range(min_len):
        # Find any authoritative TimeSig or pickup len attribute at this bar across staves.
        ref_timesig: Optional[ET.Element] = None
        ref_len: Optional[str] = None
        for ms in staff_measures:
            m = ms[idx]
            if ref_len is None and "len" in m.attrib:
                ref_len = m.attrib["len"]
            voices = m.findall("voice")
            if ref_timesig is None and voices:
                hdr, _ = _split_voice_header_and_body(voices[0])
                if "TimeSig" in hdr:
                    ref_timesig = hdr["TimeSig"]
        if ref_len is not None:
            for ms in staff_measures:
                if "len" not in ms[idx].attrib:
                    ms[idx].attrib["len"] = ref_len
        if ref_timesig is not None:
            for ms in staff_measures:
                voices = ms[idx].findall("voice")
                if not voices:
                    continue
                hdr, body = _split_voice_header_and_body(voices[0])
                if "TimeSig" not in hdr:
                    hdr["TimeSig"] = copy.deepcopy(ref_timesig)
                    rebuilt = _rebuild_voice(hdr, body)
                    # Replace voice 0 in-place
                    children = list(ms[idx])
                    v0_pos = children.index(voices[0])
                    ms[idx].remove(voices[0])
                    ms[idx].insert(v0_pos, rebuilt)


def _iter_spanners_with_parent(
    voice_el: ET.Element,
) -> List[Tuple[ET.Element, ET.Element, Optional[str]]]:
    """Yields `(parent_el, spanner_el, note_pitch_or_None)` in document order inside a voice."""
    results: List[Tuple[ET.Element, ET.Element, Optional[str]]] = []

    def _walk(parent: ET.Element, active_note_pitch: Optional[str]) -> None:
        pitch = active_note_pitch
        if parent.tag == "Note":
            p_txt = parent.findtext("pitch")
            if p_txt is not None:
                pitch = p_txt.strip()
        for child in list(parent):
            if child.tag == "Spanner":
                results.append((parent, child, pitch))
            else:
                _walk(child, pitch)

    _walk(voice_el, None)
    return results


def _set_spanner_measure_offset(spanner: ET.Element, direction_tag: str, delta: int) -> bool:
    """Updates `<next|prev><location><measures>` when a cross-measure spanner shifted.

    Returns True if the element was modified.
    """
    dir_el = spanner.find(direction_tag)
    if dir_el is None:
        return False
    loc_el = dir_el.find("location")
    if loc_el is None:
        return False
    meas_el = loc_el.find("measures")
    if delta == 0:
        if meas_el is not None:
            loc_el.remove(meas_el)
            return True
        return False
    desired = str(delta)
    if meas_el is None:
        meas_el = ET.Element("measures")
        meas_el.text = desired
        loc_el.insert(0, meas_el)
        return True
    if (meas_el.text or "").strip() != desired:
        meas_el.text = desired
        return True
    return False


def _get_spanner_measure_offset(spanner: ET.Element, direction_tag: str) -> int:
    dir_el = spanner.find(direction_tag)
    if dir_el is None:
        return 0
    loc_el = dir_el.find("location")
    if loc_el is None:
        return 0
    meas_el = loc_el.find("measures")
    if meas_el is None or not meas_el.text:
        return 0
    try:
        return int(meas_el.text.strip())
    except ValueError:
        return 0


def repair_staff_spanners(
    staff_el: ET.Element, stats: Optional[Dict[str, int]] = None
) -> int:
    """Validates and repairs cross-measure `<Spanner>` (Tie, Slur, HairPin, etc.) pairs.

    Repairs:
      1. Removes unmatched closing `<Spanner><prev>` or opening `<Spanner><next>` orphans
         left behind when adjacent measures come from different branches.
      2. For `<Spanner type="Tie">`: strips invalid ties whose start/end `<Note><pitch>`
         no longer match across a merged barline, or whose measure distance grew > 1 due
         to a measure inserted in the middle of the tie.
      3. For cross-measure `<Spanner>` pairs (such as `<Spanner type="Slur">`) whose
         `<location><measures>` offset went stale after an inserted/deleted measure,
         rewrites `<next>` and `<prev>` measure offsets to the true bar distance.

    Returns the number of repairs performed.
    """
    repairs = 0
    # Keyed by (voice_idx, sp_type) -> stack of (measure_idx, parent_el, spanner_el, pitch)
    open_stacks: Dict[Tuple[int, str], List[Tuple[int, ET.Element, ET.Element, Optional[str]]]] = {}

    for m_idx, measure in enumerate(staff_el.findall("Measure")):
        for v_idx, voice in enumerate(measure.findall("voice")):
            for parent, spanner, note_pitch in _iter_spanners_with_parent(voice):
                sp_type = spanner.get("type", "Unknown")
                has_next = spanner.find("next") is not None
                has_prev = spanner.find("prev") is not None
                key = (v_idx, sp_type)

                if has_next and not has_prev:
                    open_stacks.setdefault(key, []).append((m_idx, parent, spanner, note_pitch))
                elif has_prev and not has_next:
                    stack = open_stacks.get(key)
                    if not stack:
                        # Orphaned closing spanner -> strip it.
                        parent.remove(spanner)
                        repairs += 1
                        continue

                    open_m, open_parent, open_sp, open_pitch = stack.pop(0)
                    delta = m_idx - open_m

                    # Tie-specific validation: pitches must match and cross-bar distance <= 1.
                    if sp_type == "Tie":
                        pitch_mismatch = (
                            open_pitch is not None
                            and note_pitch is not None
                            and open_pitch != note_pitch
                        )
                        if pitch_mismatch or delta > 1:
                            open_parent.remove(open_sp)
                            parent.remove(spanner)
                            repairs += 1
                            continue

                    # Repair stale cross-measure <location><measures> offsets.
                    if delta > 0:
                        old_next = _get_spanner_measure_offset(open_sp, "next")
                        old_prev = _get_spanner_measure_offset(spanner, "prev")
                        if old_next != delta or old_prev != -delta:
                            changed_a = _set_spanner_measure_offset(open_sp, "next", delta)
                            changed_b = _set_spanner_measure_offset(spanner, "prev", -delta)
                            if changed_a or changed_b:
                                repairs += 1

    # Any remaining unclosed opening spanners are orphans -> strip them.
    for stack in open_stacks.values():
        for _, open_parent, open_sp, _ in stack:
            open_parent.remove(open_sp)
            repairs += 1

    if repairs > 0 and stats is not None:
        stats["spanners_repaired"] = stats.get("spanners_repaired", 0) + repairs
    return repairs


def validate_staff_spanners(
    staff_el: ET.Element, staff_id: str
) -> List[MergeConflict]:
    """Checks that cross-measure `<Spanner>` `<next>`/`<prev>` pairs remain balanced and valid."""
    open_stacks: Dict[Tuple[int, str], List[Tuple[int, ET.Element, Optional[str]]]] = {}
    warnings: List[MergeConflict] = []
    for m_idx, measure in enumerate(staff_el.findall("Measure"), start=1):
        for v_idx, voice in enumerate(measure.findall("voice")):
            for _, spanner, note_pitch in _iter_spanners_with_parent(voice):
                sp_type = spanner.get("type", "Unknown")
                has_next = spanner.find("next") is not None
                has_prev = spanner.find("prev") is not None
                key = (v_idx, sp_type)
                if has_next and not has_prev:
                    open_stacks.setdefault(key, []).append((m_idx, spanner, note_pitch))
                elif has_prev and not has_next:
                    stack = open_stacks.get(key)
                    if not stack:
                        warnings.append(
                            MergeConflict(
                                layer="spanner",
                                location=f"staff {staff_id}, measure {m_idx}",
                                description=(
                                    f"Unmatched closing <Spanner type='{sp_type}'> "
                                    f"after measure merge"
                                ),
                                staff_id=staff_id,
                                measure_number=m_idx,
                            )
                        )
                    else:
                        open_m, open_sp, open_pitch = stack.pop(0)
                        delta = m_idx - open_m
                        if (
                            sp_type == "Tie"
                            and open_pitch is not None
                            and note_pitch is not None
                            and open_pitch != note_pitch
                        ):
                            warnings.append(
                                MergeConflict(
                                    layer="spanner",
                                    location=f"staff {staff_id}, measure {m_idx}",
                                    description=(
                                        f"Mismatched pitch across <Spanner type='Tie'> "
                                        f"({open_pitch} -> {note_pitch})"
                                    ),
                                    staff_id=staff_id,
                                    measure_number=m_idx,
                                )
                            )
                        elif delta > 0:
                            next_off = _get_spanner_measure_offset(open_sp, "next")
                            prev_off = _get_spanner_measure_offset(spanner, "prev")
                            if next_off != delta or prev_off != -delta:
                                warnings.append(
                                    MergeConflict(
                                        layer="spanner",
                                        location=f"staff {staff_id}, measure {m_idx}",
                                        description=(
                                            f"Stale <Spanner type='{sp_type}'> measure offset "
                                            f"(expected ±{delta}, got {next_off}/{prev_off})"
                                        ),
                                        staff_id=staff_id,
                                        measure_number=m_idx,
                                    )
                                )

    for (_, sp_type), stack in sorted(open_stacks.items()):
        if stack:
            warnings.append(
                MergeConflict(
                    layer="spanner",
                    location=f"staff {staff_id}",
                    description=(
                        f"{len(stack)} unclosed <Spanner type='{sp_type}'> "
                        f"spanning across merged measure boundary"
                    ),
                    staff_id=staff_id,
                )
            )
    return warnings


def _merge_metatags_3way(
    base_score: ET.Element,
    ours_score: ET.Element,
    theirs_score: ET.Element,
    merged_score: ET.Element,
    strategy: str,
    resolver: Optional[ResolverFn],
    conflicts: List[MergeConflict],
    stats: Dict[str, int],
) -> None:
    def _to_map(el: ET.Element) -> Dict[str, str]:
        return {
            mt.get("name", ""): (mt.text or "")
            for mt in el.findall("metaTag")
            if mt.get("name")
        }

    b_map = _to_map(base_score)
    o_map = _to_map(ours_score)
    t_map = _to_map(theirs_score)

    all_keys = sorted(set(b_map) | set(o_map) | set(t_map))
    final_map: Dict[str, str] = {}

    for key in all_keys:
        bv, ov, tv = b_map.get(key), o_map.get(key), t_map.get(key)
        if ov == tv:
            if ov is not None:
                final_map[key] = ov
        elif ov == bv:
            if tv is not None:
                final_map[key] = tv
                stats["metadata_from_theirs"] = stats.get("metadata_from_theirs", 0) + 1
        elif tv == bv:
            if ov is not None:
                final_map[key] = ov
                stats["metadata_from_ours"] = stats.get("metadata_from_ours", 0) + 1
        else:
            conflict = MergeConflict(
                layer="metadata",
                location=f"metaTag[{key}]",
                description=f"Conflicting edits to metaTag '{key}'",
                base_summary=repr(bv),
                ours_summary=repr(ov),
                theirs_summary=repr(tv),
            )
            choice = _resolve_conflict(conflict, strategy, resolver)
            conflicts.append(conflict)
            chosen = ov if choice == "ours" else (tv if choice == "theirs" else bv)
            if chosen is not None:
                final_map[key] = chosen

    # Update existing metaTag elements in merged_score in-place or append new ones
    existing = {mt.get("name"): mt for mt in merged_score.findall("metaTag")}
    for name, el in list(existing.items()):
        if name not in final_map:
            merged_score.remove(el)
        else:
            el.text = final_map[name]
    for name, val in final_map.items():
        if name not in existing:
            mt = ET.SubElement(merged_score, "metaTag", {"name": name})
            mt.text = val


def _merge_parts_3way(
    base_score: ET.Element,
    ours_score: ET.Element,
    theirs_score: ET.Element,
    merged_score: ET.Element,
    strategy: str,
    resolver: Optional[ResolverFn],
    conflicts: List[MergeConflict],
    stats: Dict[str, int],
) -> None:
    def _part_map(score: ET.Element) -> Dict[str, ET.Element]:
        return {
            (p.get("id") or str(i)): p
            for i, p in enumerate(score.findall("Part"), start=1)
        }

    b_parts = _part_map(base_score)
    o_parts = _part_map(ours_score)
    t_parts = _part_map(theirs_score)

    all_ids = sorted(
        set(b_parts) | set(o_parts) | set(t_parts),
        key=lambda x: (0, int(x)) if x.isdigit() else (1, x),
    )

    merged_parts: List[ET.Element] = []
    for pid in all_ids:
        bp, op, tp = b_parts.get(pid), o_parts.get(pid), t_parts.get(pid)
        bh = _canonical_xml_hash(bp) if bp is not None else None
        oh = _canonical_xml_hash(op) if op is not None else None
        th = _canonical_xml_hash(tp) if tp is not None else None

        if oh == th:
            if op is not None:
                merged_parts.append(copy.deepcopy(op))
        elif oh == bh:
            if tp is not None:
                merged_parts.append(copy.deepcopy(tp))
                stats["parts_from_theirs"] = stats.get("parts_from_theirs", 0) + 1
        elif th == bh:
            if op is not None:
                merged_parts.append(copy.deepcopy(op))
                stats["parts_from_ours"] = stats.get("parts_from_ours", 0) + 1
        else:
            conflict = MergeConflict(
                layer="part",
                location=f"Part[id={pid}]",
                description=f"Conflicting edits to Part {pid} definition/instrumentation",
                base_summary=(bp.findtext("trackName") if bp is not None else None),
                ours_summary=(op.findtext("trackName") if op is not None else None),
                theirs_summary=(tp.findtext("trackName") if tp is not None else None),
            )
            choice = _resolve_conflict(conflict, strategy, resolver)
            conflicts.append(conflict)
            chosen = op if choice == "ours" else (tp if choice == "theirs" else bp)
            if chosen is not None:
                merged_parts.append(copy.deepcopy(chosen))

    # Replace Part elements at the position of the first existing Part
    children = list(merged_score)
    first_part_idx = next(
        (i for i, ch in enumerate(children) if ch.tag == "Part"),
        len(children),
    )
    for old_p in merged_score.findall("Part"):
        merged_score.remove(old_p)
    for offset, new_p in enumerate(merged_parts):
        merged_score.insert(first_part_idx + offset, new_p)


def merge_mscx_3way(
    base_root: ET.Element,
    ours_root: ET.Element,
    theirs_root: ET.Element,
    strategy: str = "fail",
    resolver: Optional[ResolverFn] = None,
) -> Tuple[ET.Element, List[MergeConflict], Dict[str, int]]:
    """Performs a 3-way XML merge on MuseScore `.mscx` root elements.

    Returns `(merged_root, conflicts, stats)`.
    """
    merged_root = copy.deepcopy(base_root)
    base_score = base_root.find("Score") if base_root.find("Score") is not None else base_root
    ours_score = ours_root.find("Score") if ours_root.find("Score") is not None else ours_root
    theirs_score = theirs_root.find("Score") if theirs_root.find("Score") is not None else theirs_root
    merged_score = merged_root.find("Score") if merged_root.find("Score") is not None else merged_root

    conflicts: List[MergeConflict] = []
    stats: Dict[str, int] = {}

    # 1. Merge <metaTag>
    _merge_metatags_3way(
        base_score, ours_score, theirs_score, merged_score,
        strategy, resolver, conflicts, stats,
    )

    # 2. Merge <Part> / <Instrument>
    _merge_parts_3way(
        base_score, ours_score, theirs_score, merged_score,
        strategy, resolver, conflicts, stats,
    )

    # 3. Merge <Staff> / <Measure>
    def _staff_map(score: ET.Element) -> Dict[str, ET.Element]:
        return {
            (s.get("id") or str(i)): s
            for i, s in enumerate(score.findall("Staff"), start=1)
        }

    b_staves = _staff_map(base_score)
    o_staves = _staff_map(ours_score)
    t_staves = _staff_map(theirs_score)

    all_staff_ids = sorted(
        set(b_staves) | set(o_staves) | set(t_staves),
        key=lambda x: (0, int(x)) if x.isdigit() else (1, x),
    )

    # Remove old Staff elements and rebuild in order
    for old_s in merged_score.findall("Staff"):
        merged_score.remove(old_s)

    # Pre-compute shared cross-staff measure alignments across all staves present in base, ours, and theirs
    # so structural bar insertions/deletions stay synchronized across staves (even when one staff has
    # repeated rest measures that would otherwise align ambiguously).
    common_sids = [
        sid for sid in all_staff_ids if sid in b_staves and sid in o_staves and sid in t_staves
    ]
    shared_o_align: Optional[Tuple[Dict[int, List[int]], Dict[int, Tuple[str, Optional[int]]]]] = None
    shared_t_align: Optional[Tuple[Dict[int, List[int]], Dict[int, Tuple[str, Optional[int]]]]] = None
    base_measure_count: Optional[int] = None

    if common_sids:
        b_lists = [b_staves[sid].findall("Measure") for sid in common_sids]
        o_lists = [o_staves[sid].findall("Measure") for sid in common_sids]
        t_lists = [t_staves[sid].findall("Measure") for sid in common_sids]
        b_lens = {len(ms) for ms in b_lists}
        o_lens = {len(ms) for ms in o_lists}
        t_lens = {len(ms) for ms in t_lists}
        if len(b_lens) == 1 and len(o_lens) == 1 and len(t_lens) == 1:
            b_n = next(iter(b_lens))
            o_n = next(iter(o_lens))
            t_n = next(iter(t_lens))
            base_measure_count = b_n
            b_cols = [[b_lists[k][i] for k in range(len(common_sids))] for i in range(b_n)]
            o_cols = [[o_lists[k][i] for k in range(len(common_sids))] for i in range(o_n)]
            t_cols = [[t_lists[k][i] for k in range(len(common_sids))] for i in range(t_n)]
            shared_o_align = _align_measure_columns(b_cols, o_cols)
            shared_t_align = _align_measure_columns(b_cols, t_cols)

    # First pass: merge common staves so we have a reference merged measure timeline
    # for realigning any newly added staff.
    built_staves: Dict[str, ET.Element] = {}
    reference_measures: List[ET.Element] = []

    for sid in common_sids:
        bs, os_, ts = b_staves[sid], o_staves[sid], t_staves[sid]
        new_staff = copy.deepcopy(bs)
        for old_m in new_staff.findall("Measure"):
            new_staff.remove(old_m)

        merged_measures = _merge_sequence_3way(
            bs.findall("Measure"),
            os_.findall("Measure"),
            ts.findall("Measure"),
            staff_id=sid,
            strategy=strategy,
            resolver=resolver,
            conflicts=conflicts,
            stats=stats,
            o_alignment=shared_o_align,
            t_alignment=shared_t_align,
        )
        for m in merged_measures:
            new_staff.append(m)

        # Repair and validate cross-measure spanners (ties, slurs, etc.)
        repair_staff_spanners(new_staff, stats)
        spanner_issues = validate_staff_spanners(new_staff, sid)
        conflicts.extend(spanner_issues)

        built_staves[sid] = new_staff
        if not reference_measures:
            reference_measures = merged_measures

    # Second pass: handle added/deleted staves in score order.
    for sid in all_staff_ids:
        if sid in built_staves:
            continue
        bs, os_, ts = b_staves.get(sid), o_staves.get(sid), t_staves.get(sid)
        if bs is None:
            # Newly added staff
            if os_ is not None and ts is None:
                added = (
                    _realign_added_staff_to_timeline(
                        os_, base_measure_count, shared_t_align[0], shared_t_align[1], reference_measures
                    )
                    if base_measure_count is not None and shared_t_align is not None
                    else copy.deepcopy(os_)
                )
                repair_staff_spanners(added, stats)
                built_staves[sid] = added
                stats["staves_from_ours"] = stats.get("staves_from_ours", 0) + 1
            elif ts is not None and os_ is None:
                added = (
                    _realign_added_staff_to_timeline(
                        ts, base_measure_count, shared_o_align[0], shared_o_align[1], reference_measures
                    )
                    if base_measure_count is not None and shared_o_align is not None
                    else copy.deepcopy(ts)
                )
                repair_staff_spanners(added, stats)
                built_staves[sid] = added
                stats["staves_from_theirs"] = stats.get("staves_from_theirs", 0) + 1
            elif os_ is not None and ts is not None:
                if _canonical_xml_hash(os_) == _canonical_xml_hash(ts):
                    built_staves[sid] = copy.deepcopy(os_)
                else:
                    conflict = MergeConflict(
                        layer="notation",
                        location=f"staff {sid}",
                        description=f"Both sides added different Staff id={sid}",
                        staff_id=sid,
                    )
                    choice = _resolve_conflict(conflict, strategy, resolver)
                    conflicts.append(conflict)
                    if choice == "theirs":
                        built_staves[sid] = copy.deepcopy(ts)
                    elif choice == "ours":
                        built_staves[sid] = copy.deepcopy(os_)
            continue

        # Staff existed in base, deleted on at least one side
        if os_ is None and ts is None:
            continue
        if os_ is None and ts is not None:
            if _canonical_xml_hash(ts) == _canonical_xml_hash(bs):
                continue  # deleted in ours, unchanged in theirs
            conflict = MergeConflict(
                layer="notation",
                location=f"staff {sid}",
                description=f"Staff {sid} deleted in ours but modified in theirs",
                staff_id=sid,
            )
            choice = _resolve_conflict(conflict, strategy, resolver)
            conflicts.append(conflict)
            if choice == "theirs":
                built_staves[sid] = copy.deepcopy(ts)
            elif choice == "base":
                built_staves[sid] = copy.deepcopy(bs)
            continue
        if ts is None and os_ is not None:
            if _canonical_xml_hash(os_) == _canonical_xml_hash(bs):
                continue  # deleted in theirs, unchanged in ours
            conflict = MergeConflict(
                layer="notation",
                location=f"staff {sid}",
                description=f"Staff {sid} deleted in theirs but modified in ours",
                staff_id=sid,
            )
            choice = _resolve_conflict(conflict, strategy, resolver)
            conflicts.append(conflict)
            if choice == "ours":
                built_staves[sid] = copy.deepcopy(os_)
            elif choice == "base":
                built_staves[sid] = copy.deepcopy(bs)
            continue

    ordered_staves = [built_staves[sid] for sid in all_staff_ids if sid in built_staves]
    _synchronize_score_timesigs(ordered_staves)
    for st in ordered_staves:
        merged_score.append(st)

    return merged_root, conflicts, stats


def cherry_pick_measures(
    source_root: ET.Element,
    target_root: ET.Element,
    measure_range: Tuple[int, int],
    staff_id: Optional[str] = None,
) -> Tuple[ET.Element, Dict[str, int]]:
    """Copies 1-based inclusive `measure_range` from `source_root` into `target_root`."""
    start_m, end_m = measure_range
    if start_m < 1 or end_m < start_m:
        raise ValueError(f"Invalid measure range: {measure_range}")

    result_root = copy.deepcopy(target_root)
    src_score = source_root.find("Score") if source_root.find("Score") is not None else source_root
    dst_score = result_root.find("Score") if result_root.find("Score") is not None else result_root

    src_staves = {
        (s.get("id") or str(i)): s
        for i, s in enumerate(src_score.findall("Staff"), start=1)
    }
    dst_staves = {
        (s.get("id") or str(i)): s
        for i, s in enumerate(dst_score.findall("Staff"), start=1)
    }

    target_sids = [staff_id] if staff_id is not None else sorted(
        set(src_staves) & set(dst_staves),
        key=lambda x: (0, int(x)) if x.isdigit() else (1, x),
    )

    replaced = 0
    for sid in target_sids:
        if sid not in src_staves or sid not in dst_staves:
            raise ValueError(f"Staff '{sid}' not found in both source and target scores.")
        src_measures = src_staves[sid].findall("Measure")
        dst_staff = dst_staves[sid]
        dst_measures = dst_staff.findall("Measure")

        # Keep non-Measure children (like VBox) in place and splice Measures
        non_measure_children = [ch for ch in list(dst_staff) if ch.tag != "Measure"]
        new_measures = list(dst_measures)

        for m_num in range(start_m, end_m + 1):
            idx = m_num - 1
            if idx >= len(src_measures):
                raise IndexError(
                    f"Measure {m_num} out of range for source staff {sid} ({len(src_measures)} measures)."
                )
            src_copy = copy.deepcopy(src_measures[idx])
            if idx < len(new_measures):
                new_measures[idx] = src_copy
            else:
                new_measures.append(src_copy)
            replaced += 1

        dst_staff[:] = non_measure_children + new_measures

    return result_root, {"measures_cherry_picked": replaced}
