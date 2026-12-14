"""3-way merge hardening & shared fixture regression suite.

Exercises all 5 real-world `.mscx` 3-way merge edge-case categories plus the 5
semantic musical edit fixtures (paired `.mscx` + MusicXML) through the real
ScoreControl merge and diff engines.
"""

from __future__ import annotations

import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "api"))
sys.path.insert(0, str(ROOT / "tests" / "engine_py"))

from _engine.core import diff_files, merge_files  # noqa: E402
from _engine.merge.mscx_merger import validate_staff_spanners  # noqa: E402
from fixtures import (  # noqa: E402
    PartSpec,
    build_mscx,
    build_musicxml,
    fixture_cross_barline_spanners,
    fixture_insert_delete_realignment,
    fixture_midpiece_key_time_changes,
    fixture_multivoice_staves,
    fixture_pickup_bars,
    fixture_semantic_added_removed_part,
    fixture_semantic_chord_revoicing,
    fixture_semantic_dynamic_articulation_pass,
    fixture_semantic_lyric_pass,
    fixture_semantic_transposition,
    measure,
    note,
)


def _write_mscx(path: Path, parts: tuple[PartSpec, ...], title: str = "Fixture") -> Path:
    path.write_text(build_mscx(parts, title), encoding="utf-8")
    return path


def _write_mxml(path: Path, parts: tuple[PartSpec, ...], title: str = "Fixture") -> Path:
    path.write_text(build_musicxml(parts, title), encoding="utf-8")
    return path


def _staff_measure_pitches(root: ET.Element, staff_id: str) -> list[list[int]]:
    score = root.find("Score")
    assert score is not None
    staff = next(s for s in score.findall("Staff") if s.get("id") == staff_id)
    out: list[list[int]] = []
    for m in staff.findall("Measure"):
        pitches = [int(p.text) for p in m.findall(".//Note/pitch") if p.text]
        out.append(pitches)
    return out


# ─── 1. Inserted & deleted measures + cross-staff bar realignment ────────────


def test_merge_inserted_measure_realigns_all_staves_with_downstream_edits(tmp_path):
    fx = fixture_insert_delete_realignment()
    base = _write_mscx(tmp_path / "base.mscx", fx["base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["ours_insert"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["theirs_edit"])
    out = tmp_path / "merged.mscx"

    res = merge_files(base, ours, theirs, out)
    assert res["success"] and res["conflicts"] == [], res

    root = ET.parse(out).getroot()
    # Both staves must have 5 measures, aligned:
    # Soprano: [72, 71 (inserted), 74, 76, 79 (edited in theirs)]
    # Alto:    [[], [] (inserted), [], [67] (edited in theirs), []]
    assert _staff_measure_pitches(root, "1") == [[72], [71], [74], [76], [79]]
    assert _staff_measure_pitches(root, "2") == [[], [], [], [67], []]


def test_merge_deleted_measure_realigns_all_staves_with_downstream_edits(tmp_path):
    fx = fixture_insert_delete_realignment()
    base = _write_mscx(tmp_path / "base.mscx", fx["base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["ours_delete"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["theirs_edit"])
    out = tmp_path / "merged.mscx"

    res = merge_files(base, ours, theirs, out)
    assert res["success"] and res["conflicts"] == [], res

    root = ET.parse(out).getroot()
    # Bar 2 deleted across both staves; bar 3 (Alto) and bar 4 (Soprano) edits from theirs preserved!
    assert _staff_measure_pitches(root, "1") == [[72], [76], [79]]
    assert _staff_measure_pitches(root, "2") == [[], [67], []]


def test_merge_added_staff_realigns_to_measure_insertion_on_other_branch(tmp_path):
    fx = fixture_insert_delete_realignment()
    tenor = PartSpec(
        "3",
        "Tenor",
        "F",
        (
            measure([note(55, "whole")], key_fifths=0, time_sig=(4, 4), clef="F"),
            measure([note(57, "whole")]),
            measure([note(59, "whole")]),
            measure([note(60, "whole")]),
        ),
    )
    base = _write_mscx(tmp_path / "base.mscx", fx["base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["ours_insert"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["base"] + (tenor,))
    out = tmp_path / "merged.mscx"

    res = merge_files(base, ours, theirs, out)
    assert res["success"] and res["conflicts"] == [], res

    root = ET.parse(out).getroot()
    # Newly added Tenor staff must be padded with a whole-measure rest at index 1 so all 3 staves have 5 bars.
    assert len(_staff_measure_pitches(root, "1")) == 5
    assert len(_staff_measure_pitches(root, "2")) == 5
    assert _staff_measure_pitches(root, "3") == [[55], [], [57], [59], [60]]


# ─── 2. Mid-piece key signature and time signature changes ───────────────────


def test_merge_midpiece_keysig_with_orthogonal_note_edits(tmp_path):
    fx = fixture_midpiece_key_time_changes()
    base = _write_mscx(tmp_path / "base.mscx", fx["base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["ours_keysig"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["theirs_notes"])
    out = tmp_path / "merged.mscx"

    res = merge_files(base, ours, theirs, out)
    assert res["success"] and res["conflicts"] == [], res

    root = ET.parse(out).getroot()
    s1_m3 = root.findall("./Score/Staff[@id='1']/Measure")[2]
    assert s1_m3.find("./voice/KeySig/concertKey") is not None
    assert s1_m3.findtext("./voice/KeySig/concertKey") == "2"
    assert [int(p.text) for p in s1_m3.findall(".//Note/pitch")] == [66, 69]


def test_merge_midpiece_keysig_and_timesig_on_same_bar(tmp_path):
    fx = fixture_midpiece_key_time_changes()
    base = _write_mscx(tmp_path / "base.mscx", fx["base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["ours_keysig"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["theirs_timesig"])
    out = tmp_path / "merged.mscx"

    res = merge_files(base, ours, theirs, out)
    assert res["success"] and res["conflicts"] == [], res

    root = ET.parse(out).getroot()
    for sid in ("1", "2"):
        m3 = root.findall(f"./Score/Staff[@id='{sid}']/Measure")[2]
        assert m3.findtext("./voice/KeySig/concertKey") == "2"
        assert m3.findtext("./voice/TimeSig/sigN") == "3"
        assert m3.findtext("./voice/TimeSig/sigD") == "4"


def test_merge_conflicting_midpiece_keysig_produces_structured_conflict(tmp_path):
    fx = fixture_midpiece_key_time_changes()
    base = _write_mscx(tmp_path / "base.mscx", fx["base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["ours_keysig"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["theirs_clash_keysig"])
    out = tmp_path / "conflict.mscx"

    res = merge_files(base, ours, theirs, out)
    assert not res["success"] and not out.exists()
    assert any("KeySig" in c["description"] and c["measure_number"] == 3 for c in res["conflicts"])


# ─── 3. Pickup (anacrusis) bars ──────────────────────────────────────────────


def test_merge_existing_pickup_bar_preserves_len_and_merges_voices(tmp_path):
    fx = fixture_pickup_bars()
    base = _write_mscx(tmp_path / "base.mscx", fx["existing_base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["existing_ours"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["existing_theirs"])
    out = tmp_path / "merged.mscx"

    res = merge_files(base, ours, theirs, out)
    assert res["success"] and res["conflicts"] == [], res

    root = ET.parse(out).getroot()
    measures = root.findall("./Score/Staff[@id='1']/Measure")
    assert len(measures) == 3
    pickup = measures[0]
    assert pickup.get("len") == "1/4"
    assert pickup.findtext("irregular") == "1"
    assert pickup.findtext("./voice/TimeSig/sigN") == "4"
    assert pickup.findtext("./voice/TimeSig/sigD") == "4"
    # Voice 1 from ours (69), Voice 2 from theirs (62), and bar 3 from theirs (76)
    v0, v1 = pickup.findall("voice")
    assert [int(p.text) for p in v0.findall(".//Note/pitch")] == [69]
    assert [int(p.text) for p in v1.findall(".//Note/pitch")] == [62]
    assert [int(p.text) for p in measures[2].findall(".//Note/pitch")] == [76, 62]


def test_merge_newly_inserted_pickup_bar_avoids_duplicate_signatures(tmp_path):
    fx = fixture_pickup_bars()
    base = _write_mscx(tmp_path / "base.mscx", fx["insert_base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["insert_ours"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["insert_theirs"])
    out = tmp_path / "merged.mscx"

    res = merge_files(base, ours, theirs, out)
    assert res["success"] and res["conflicts"] == [], res

    root = ET.parse(out).getroot()
    measures = root.findall("./Score/Staff[@id='1']/Measure")
    assert len(measures) == 3
    # Pickup bar carries len="1/4" + Clef/KeySig/TimeSig
    assert measures[0].get("len") == "1/4"
    assert measures[0].find("./voice/TimeSig") is not None
    assert measures[0].find("./voice/KeySig") is not None
    # Original Measure 1 (now index 1) has theirs's edited notes and NO duplicate TimeSig/KeySig/Clef!
    assert measures[1].find("./voice/TimeSig") is None
    assert measures[1].find("./voice/KeySig") is None
    assert measures[1].find("./voice/Clef") is None
    assert [int(p.text) for p in measures[1].findall(".//Note/pitch")] == [62, 66]


# ─── 4. Multi-voice staves ───────────────────────────────────────────────────


def test_merge_multivoice_independent_voices_clean_and_same_voice_conflicts(tmp_path):
    fx = fixture_multivoice_staves()
    base = _write_mscx(tmp_path / "base.mscx", fx["base"])
    ours = _write_mscx(tmp_path / "ours.mscx", fx["ours"])
    theirs_clean = _write_mscx(tmp_path / "theirs_clean.mscx", fx["theirs_clean"])
    out = tmp_path / "merged.mscx"

    clean = merge_files(base, ours, theirs_clean, out)
    assert clean["success"] and clean["conflicts"] == [], clean
    assert clean["stats"].get("measures_voice_merged", 0) >= 2

    root = ET.parse(out).getroot()
    m2 = root.findall("./Score/Staff[@id='1']/Measure")[1]
    m2_v1, m2_v2 = m2.findall("voice")
    assert [int(p.text) for p in m2_v1.findall(".//Note/pitch")] == [79, 77]
    assert [int(p.text) for p in m2_v2.findall(".//Note/pitch")] == [64, 62]

    m3 = root.findall("./Score/Staff[@id='1']/Measure")[2]
    m3_v1, m3_v2 = m3.findall("voice")
    assert [int(p.text) for p in m3_v1.findall(".//Note/pitch")] == [76]
    assert [int(p.text) for p in m3_v2.findall(".//Note/pitch")] == [60]

    # Same-voice overlapping edit still produces a structured conflict!
    theirs_conflict = _write_mscx(tmp_path / "theirs_conflict.mscx", fx["theirs_conflict"])
    clash = merge_files(base, ours, theirs_conflict, tmp_path / "clash.mscx")
    assert not clash["success"]
    assert len(clash["conflicts"]) == 1
    assert clash["conflicts"][0]["measure_number"] == 2
    assert "voice 1" in clash["conflicts"][0]["description"].lower()


# ─── 5. Cross-barline ties and slurs validation & repair ─────────────────────


def test_merge_repairs_orphaned_and_mismatched_cross_barline_ties(tmp_path):
    fx = fixture_cross_barline_spanners()
    base = _write_mscx(tmp_path / "base.mscx", fx["tie_base"])
    theirs = _write_mscx(tmp_path / "theirs.mscx", fx["tie_theirs_edit_m2"])

    # Case A: ours removes tie start in bar 1 while theirs edits bar 2 keeping <prev>.
    ours_drop = _write_mscx(tmp_path / "ours_drop.mscx", fx["tie_ours_drop_start"])
    out_drop = tmp_path / "merged_drop.mscx"
    res_drop = merge_files(base, ours_drop, theirs, out_drop)
    assert res_drop["success"] and res_drop["conflicts"] == [], res_drop
    assert res_drop["stats"].get("spanners_repaired", 0) >= 1
    root_drop = ET.parse(out_drop).getroot()
    staff_drop = root_drop.find("./Score/Staff[@id='1']")
    assert staff_drop is not None
    assert validate_staff_spanners(staff_drop, "1") == []
    assert staff_drop.findall(".//Spanner[@type='Tie']") == []

    # Case B: ours changes tied pitch 64 -> 65 while theirs keeps 64 <prev>.
    ours_pitch = _write_mscx(tmp_path / "ours_pitch.mscx", fx["tie_ours_pitch_change"])
    out_pitch = tmp_path / "merged_pitch.mscx"
    res_pitch = merge_files(base, ours_pitch, theirs, out_pitch)
    assert res_pitch["success"] and res_pitch["conflicts"] == [], res_pitch
    assert res_pitch["stats"].get("spanners_repaired", 0) >= 1
    root_pitch = ET.parse(out_pitch).getroot()
    staff_pitch = root_pitch.find("./Score/Staff[@id='1']")
    assert staff_pitch is not None
    assert validate_staff_spanners(staff_pitch, "1") == []
    assert staff_pitch.findall(".//Spanner[@type='Tie']") == []


def test_merge_repairs_shifted_and_orphaned_cross_barline_slurs(tmp_path):
    fx = fixture_cross_barline_spanners()
    base = _write_mscx(tmp_path / "base.mscx", fx["slur_base"])

    # Case A: ours inserts a measure inside a bar 1 -> bar 3 slur; offset must update 2 -> 3.
    ours_ins = _write_mscx(tmp_path / "ours_ins.mscx", fx["slur_ours_insert"])
    theirs_tail = _write_mscx(tmp_path / "theirs_tail.mscx", fx["slur_theirs_edit_tail"])
    out_shift = tmp_path / "merged_shift.mscx"
    res_shift = merge_files(base, ours_ins, theirs_tail, out_shift)
    assert res_shift["success"] and res_shift["conflicts"] == [], res_shift
    assert res_shift["stats"].get("spanners_repaired", 0) >= 1

    root_shift = ET.parse(out_shift).getroot()
    staff_shift = root_shift.find("./Score/Staff[@id='1']")
    assert staff_shift is not None
    assert validate_staff_spanners(staff_shift, "1") == []
    slurs = staff_shift.findall(".//Spanner[@type='Slur']")
    assert len(slurs) == 2
    assert slurs[0].findtext("./next/location/measures") == "3"
    assert slurs[1].findtext("./prev/location/measures") == "-3"

    # Case B: theirs removes slur closing endpoint -> orphaned opening slur is stripped cleanly.
    theirs_drop = _write_mscx(tmp_path / "theirs_drop.mscx", fx["slur_theirs_drop_stop"])
    out_orphan = tmp_path / "merged_orphan.mscx"
    res_orphan = merge_files(base, base, theirs_drop, out_orphan)
    assert res_orphan["success"] and res_orphan["conflicts"] == [], res_orphan
    root_orphan = ET.parse(out_orphan).getroot()
    staff_orphan = root_orphan.find("./Score/Staff[@id='1']")
    assert staff_orphan is not None
    assert validate_staff_spanners(staff_orphan, "1") == []
    assert staff_orphan.findall(".//Spanner[@type='Slur']") == []


# ─── 6. Shared Semantic Musical Edit Fixtures (Both Diff & Merge) ────────────


def test_semantic_fixtures_produce_valid_musicxml_diffs_and_mscx_merges(tmp_path):
    # 1. Uniform transposition (+2 semitones in Soprano) — validates BOTH diff and 3-way merge!
    tr = fixture_semantic_transposition()
    tr_diff = diff_files(
        _write_mxml(tmp_path / "tr_before.musicxml", tr["before"], "Transposition"),
        _write_mxml(tmp_path / "tr_after.musicxml", tr["after"], "Transposition"),
    )
    assert tr_diff["cost"] > 0 and len(tr_diff["changes"]) >= 8
    tr_merge = merge_files(
        _write_mscx(tmp_path / "tr_base.mscx", tr["before"]),
        _write_mscx(tmp_path / "tr_ours.mscx", tr["after"]),
        _write_mscx(tmp_path / "tr_theirs.mscx", tr["theirs_bass"]),
        tmp_path / "tr_merged.mscx",
    )
    assert tr_merge["success"] and tr_merge["conflicts"] == []

    # 2. Chord re-voicing
    ch = fixture_semantic_chord_revoicing()
    ch_diff = diff_files(
        _write_mxml(tmp_path / "ch_before.musicxml", ch["before"], "Revoicing"),
        _write_mxml(tmp_path / "ch_after.musicxml", ch["after"], "Revoicing"),
    )
    assert ch_diff["cost"] > 0 and any(c["measure"] == "2" for c in ch_diff["changes"])

    # 3. Lyric pass
    ly = fixture_semantic_lyric_pass()
    ly_diff = diff_files(
        _write_mxml(tmp_path / "ly_before.musicxml", ly["before"], "Lyrics"),
        _write_mxml(tmp_path / "ly_after.musicxml", ly["after"], "Lyrics"),
    )
    assert ly_diff["cost"] > 0 and any("lyric" in c["kind"].lower() for c in ly_diff["changes"]), ly_diff

    # 4. Dynamic & articulation pass
    dy = fixture_semantic_dynamic_articulation_pass()
    dy_diff = diff_files(
        _write_mxml(tmp_path / "dy_before.musicxml", dy["before"], "Dynamics"),
        _write_mxml(tmp_path / "dy_after.musicxml", dy["after"], "Dynamics"),
    )
    assert dy_diff["cost"] > 0 and len(dy_diff["changes"]) >= 4, dy_diff

    # 5. Added / removed part
    pt = fixture_semantic_added_removed_part()
    add_diff = diff_files(
        _write_mxml(tmp_path / "pt_2.musicxml", pt["two_parts"], "Parts"),
        _write_mxml(tmp_path / "pt_3.musicxml", pt["three_parts"], "Parts"),
    )
    assert add_diff["cost"] > 0 and any(c["staff"] == 3 for c in add_diff["changes"]), add_diff
    rem_diff = diff_files(
        _write_mxml(tmp_path / "pt_3b.musicxml", pt["three_parts"], "Parts"),
        _write_mxml(tmp_path / "pt_2b.musicxml", pt["two_parts"], "Parts"),
    )
    assert rem_diff["cost"] > 0 and any(c["staff"] == 3 for c in rem_diff["changes"]), rem_diff

    # Ensure the shared TS test snapshot stays in sync with live engine outputs.
    import json

    snapshot_path = ROOT / "tests" / "ui" / "fixtures" / "semantic-engine-diffs.json"
    if snapshot_path.exists():
        snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
        assert len(snapshot["transposition"]) == len(tr_diff["changes"])
        assert len(snapshot["chordRevoicing"]) == len(ch_diff["changes"])
        assert len(snapshot["lyricPass"]) == len(ly_diff["changes"])
        assert len(snapshot["dynamicArticulationPass"]) == len(dy_diff["changes"])
        assert len(snapshot["addedPart"]) == len(add_diff["changes"])
        assert len(snapshot["removedPart"]) == len(rem_diff["changes"])
