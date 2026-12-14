"""Shared MuseScore 4 (.mscx) + MusicXML 4.0 test fixture generator.

Generates realistic, valid MuseScore 4 `.mscx` and paired MusicXML 4.0 scores
for both:
  1. 3-way merge edge-case testing (`api/_engine/merge/mscx_merger.py`), and
  2. Semantic musical diff grouping (`diff_files` -> `src/lib/ui/semanticDiff.ts`).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple
from xml.sax.saxutils import escape

# Standard MIDI pitch -> (step, alter, tpc)
_PITCH_TABLE: Dict[int, Tuple[str, int, int]] = {
    0: ("C", 0, 14),
    1: ("C", 1, 21),
    2: ("D", 0, 16),
    3: ("E", -1, 11),
    4: ("E", 0, 18),
    5: ("F", 0, 13),
    6: ("F", 1, 20),
    7: ("G", 0, 15),
    8: ("G", 1, 22),
    9: ("A", 0, 17),
    10: ("B", -1, 12),
    11: ("B", 0, 19),
}

# Duration name -> (musicxml divisions where quarter=2, mscx durationType, musicxml type)
_DURATIONS: Dict[str, Tuple[int, str, str]] = {
    "whole": (8, "whole", "whole"),
    "half": (4, "half", "half"),
    "quarter": (2, "quarter", "quarter"),
    "eighth": (1, "eighth", "eighth"),
    "measure": (8, "measure", "whole"),
}


def midi_to_parts(midi: int) -> Tuple[str, int, int, int]:
    """Returns `(step, alter, octave, tpc)` for a MIDI note number."""
    step, alter, tpc = _PITCH_TABLE[midi % 12]
    octave = (midi // 12) - 1
    return step, alter, octave, tpc


@dataclass(frozen=True)
class EventSpec:
    """One rhythmic event (single note, chord, or rest) in a voice."""

    pitches: Tuple[int, ...] = ()  # empty => Rest
    duration: str = "quarter"
    lyric: Optional[str] = None
    tie_start: bool = False
    tie_stop: bool = False
    tie_measures: int = 1
    staccato: bool = False
    accent: bool = False
    slur_start: bool = False
    slur_stop: bool = False
    slur_measures: int = 1
    dynamic: Optional[str] = None
    hairpin_start: Optional[str] = None  # "crescendo" | "diminuendo"
    hairpin_stop: bool = False


@dataclass(frozen=True)
class MeasureSpec:
    """One measure within a staff (supports 1..4 voices, signatures, and pickup bars)."""

    voices: Tuple[Tuple[EventSpec, ...], ...] = ()
    key_fifths: Optional[int] = None
    time_sig: Optional[Tuple[int, int]] = None
    clef: Optional[str] = None  # "G" | "F" | "C"
    pickup_len: Optional[str] = None  # e.g. "1/4", "1/2"
    irregular: bool = False


@dataclass(frozen=True)
class PartSpec:
    """One part / staff in a score."""

    id: str  # "1", "2", ...
    name: str
    clef: str = "G"
    measures: Tuple[MeasureSpec, ...] = field(default_factory=tuple)


def note(
    pitch: int,
    duration: str = "quarter",
    *,
    lyric: Optional[str] = None,
    tie_start: bool = False,
    tie_stop: bool = False,
    tie_measures: int = 1,
    staccato: bool = False,
    accent: bool = False,
    slur_start: bool = False,
    slur_stop: bool = False,
    slur_measures: int = 1,
    dynamic: Optional[str] = None,
    hairpin_start: Optional[str] = None,
    hairpin_stop: bool = False,
) -> EventSpec:
    return EventSpec(
        pitches=(pitch,),
        duration=duration,
        lyric=lyric,
        tie_start=tie_start,
        tie_stop=tie_stop,
        tie_measures=tie_measures,
        staccato=staccato,
        accent=accent,
        slur_start=slur_start,
        slur_stop=slur_stop,
        slur_measures=slur_measures,
        dynamic=dynamic,
        hairpin_start=hairpin_start,
        hairpin_stop=hairpin_stop,
    )


def chord(
    pitches: Sequence[int],
    duration: str = "quarter",
    *,
    lyric: Optional[str] = None,
    dynamic: Optional[str] = None,
    staccato: bool = False,
    accent: bool = False,
) -> EventSpec:
    return EventSpec(
        pitches=tuple(pitches),
        duration=duration,
        lyric=lyric,
        dynamic=dynamic,
        staccato=staccato,
        accent=accent,
    )


def rest(duration: str = "measure") -> EventSpec:
    return EventSpec(pitches=(), duration=duration)


def measure(
    *voices: Sequence[EventSpec],
    key_fifths: Optional[int] = None,
    time_sig: Optional[Tuple[int, int]] = None,
    clef: Optional[str] = None,
    pickup_len: Optional[str] = None,
    irregular: bool = False,
) -> MeasureSpec:
    return MeasureSpec(
        voices=tuple(tuple(v) for v in voices),
        key_fifths=key_fifths,
        time_sig=time_sig,
        clef=clef,
        pickup_len=pickup_len,
        irregular=irregular,
    )


def _mscx_clef_tag(clef: str) -> str:
    code = {"G": "G", "F": "F", "C": "C3"}.get(clef, "G")
    return f"<Clef><concertClefType>{code}</concertClefType><transposingClefType>{code}</transposingClefType></Clef>"


def _mxml_clef_tag(clef: str) -> str:
    if clef == "F":
        return "<clef><sign>F</sign><line>4</line></clef>"
    if clef == "C":
        return "<clef><sign>C</sign><line>3</line></clef>"
    return "<clef><sign>G</sign><line>2</line></clef>"


def build_mscx(parts: Sequence[PartSpec], title: str = "Fixture Score") -> str:
    """Builds a valid MuseScore 4.20 `.mscx` XML string from `PartSpec` definitions."""
    part_defs: List[str] = []
    staff_blocks: List[str] = []

    for part in parts:
        part_defs.append(
            f'<Part id="{escape(part.id)}">'
            f'<Staff id="{escape(part.id)}"><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>'
            f"<trackName>{escape(part.name)}</trackName>"
            f"<Instrument><longName>{escape(part.name)}</longName><trackName>{escape(part.name)}</trackName></Instrument>"
            f"</Part>"
        )

        m_chunks: List[str] = []
        for m in part.measures:
            m_attr = f' len="{escape(m.pickup_len)}"' if m.pickup_len else ""
            irreg_xml = "<irregular>1</irregular>" if m.irregular else ""
            voice_chunks: List[str] = []
            for v_idx, voice in enumerate(m.voices):
                inner: List[str] = []
                if v_idx == 0:
                    if m.clef is not None:
                        inner.append(_mscx_clef_tag(m.clef))
                    if m.key_fifths is not None:
                        inner.append(f"<KeySig><concertKey>{m.key_fifths}</concertKey></KeySig>")
                    if m.time_sig is not None:
                        inner.append(
                            f"<TimeSig><sigN>{m.time_sig[0]}</sigN><sigD>{m.time_sig[1]}</sigD></TimeSig>"
                        )

                for ev in voice:
                    if ev.dynamic:
                        inner.append(f"<Dynamic><subtype>{escape(ev.dynamic)}</subtype></Dynamic>")
                    if ev.hairpin_start:
                        subtype = "0" if ev.hairpin_start == "crescendo" else "1"
                        inner.append(
                            f'<Spanner type="HairPin"><HairPin><subtype>{subtype}</subtype></HairPin>'
                            f"<next><location><measures>1</measures></location></next></Spanner>"
                        )
                    if ev.slur_start:
                        loc = (
                            f"<measures>{ev.slur_measures}</measures>"
                            if ev.slur_measures > 0
                            else "<fractions>1/4</fractions>"
                        )
                        inner.append(
                            f'<Spanner type="Slur"><Slur/><next><location>{loc}</location></next></Spanner>'
                        )

                    _, mscx_dur, _ = _DURATIONS[ev.duration]
                    if not ev.pitches:
                        inner.append(f"<Rest><durationType>{mscx_dur}</durationType></Rest>")
                    else:
                        chord_inner: List[str] = [f"<durationType>{mscx_dur}</durationType>"]
                        if ev.staccato:
                            chord_inner.append("<Articulation><subtype>articStaccatoAbove</subtype></Articulation>")
                        if ev.accent:
                            chord_inner.append("<Articulation><subtype>articAccentAbove</subtype></Articulation>")
                        if ev.lyric is not None:
                            chord_inner.append(f"<Lyrics><text>{escape(ev.lyric)}</text></Lyrics>")
                        for p in ev.pitches:
                            _, _, _, tpc = midi_to_parts(p)
                            note_inner: List[str] = []
                            if ev.tie_start:
                                note_inner.append(
                                    f'<Spanner type="Tie"><Tie/>'
                                    f"<next><location><measures>{ev.tie_measures}</measures></location></next>"
                                    f"</Spanner>"
                                )
                            if ev.tie_stop:
                                note_inner.append(
                                    f'<Spanner type="Tie">'
                                    f"<prev><location><measures>{-ev.tie_measures}</measures></location></prev>"
                                    f"</Spanner>"
                                )
                            note_inner.append(f"<pitch>{p}</pitch><tpc>{tpc}</tpc>")
                            chord_inner.append(f"<Note>{''.join(note_inner)}</Note>")
                        inner.append(f"<Chord>{''.join(chord_inner)}</Chord>")

                    if ev.slur_stop:
                        loc = (
                            f"<measures>{-ev.slur_measures}</measures>"
                            if ev.slur_measures > 0
                            else "<fractions>-1/4</fractions>"
                        )
                        inner.append(
                            f'<Spanner type="Slur"><prev><location>{loc}</location></prev></Spanner>'
                        )
                    if ev.hairpin_stop:
                        inner.append(
                            '<Spanner type="HairPin"><prev><location><measures>-1</measures></location></prev></Spanner>'
                        )

                voice_chunks.append(f"<voice>{''.join(inner)}</voice>")
            m_chunks.append(f"<Measure{m_attr}>{irreg_xml}{''.join(voice_chunks)}</Measure>")

        staff_blocks.append(f'<Staff id="{escape(part.id)}">{"".join(m_chunks)}</Staff>')

    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<museScore version="4.20"><Score>'
        f'<metaTag name="workTitle">{escape(title)}</metaTag>'
        f"{''.join(part_defs)}"
        f"{''.join(staff_blocks)}"
        "</Score></museScore>"
    )


def build_musicxml(parts: Sequence[PartSpec], title: str = "Fixture Score") -> str:
    """Builds a valid MusicXML 4.0 score-partwise document from the same `PartSpec` definitions."""
    part_list = "".join(
        f'<score-part id="P{escape(p.id)}"><part-name>{escape(p.name)}</part-name></score-part>'
        for p in parts
    )

    part_blocks: List[str] = []
    for part in parts:
        m_chunks: List[str] = []
        measure_num = 0
        for idx, m in enumerate(part.measures):
            if m.irregular and idx == 0:
                num_str = "0"
                implicit = ' implicit="yes"'
            else:
                measure_num += 1
                num_str = str(measure_num)
                implicit = ""

            attrs: List[str] = []
            if idx == 0:
                attrs.append("<divisions>2</divisions>")
            if m.key_fifths is not None:
                attrs.append(f"<key><fifths>{m.key_fifths}</fifths></key>")
            if m.time_sig is not None:
                attrs.append(f"<time><beats>{m.time_sig[0]}</beats><beat-type>{m.time_sig[1]}</beat-type></time>")
            if m.clef is not None:
                attrs.append(_mxml_clef_tag(m.clef))
            elif idx == 0:
                attrs.append(_mxml_clef_tag(part.clef))
            attr_xml = f"<attributes>{''.join(attrs)}</attributes>" if attrs else ""

            voice_xml: List[str] = []
            for v_idx, voice in enumerate(m.voices):
                if v_idx > 0:
                    # Backup full voice 1 duration before emitting voice 2+
                    v0_dur = sum(_DURATIONS[e.duration][0] for e in m.voices[0])
                    voice_xml.append(f"<backup><duration>{v0_dur}</duration></backup>")
                voice_num = v_idx + 1
                for ev in voice:
                    if ev.dynamic:
                        voice_xml.append(
                            f'<direction placement="below"><direction-type><dynamics>'
                            f"<{escape(ev.dynamic)}/>"
                            f"</dynamics></direction-type></direction>"
                        )
                    if ev.hairpin_start:
                        voice_xml.append(
                            f'<direction placement="below"><direction-type>'
                            f'<wedge type="{escape(ev.hairpin_start)}"/>'
                            f"</direction-type></direction>"
                        )
                    if ev.hairpin_stop:
                        voice_xml.append(
                            '<direction placement="below"><direction-type><wedge type="stop"/></direction-type></direction>'
                        )

                    dur_val, _, xml_type = _DURATIONS[ev.duration]
                    if not ev.pitches:
                        if ev.duration == "measure":
                            voice_xml.append(
                                f'<note><rest measure="yes"/><duration>{dur_val}</duration><voice>{voice_num}</voice></note>'
                            )
                        else:
                            voice_xml.append(
                                f"<note><rest/><duration>{dur_val}</duration><voice>{voice_num}</voice><type>{xml_type}</type></note>"
                            )
                        continue

                    for n_i, p in enumerate(ev.pitches):
                        step, alter, octave, _ = midi_to_parts(p)
                        chord_tag = "<chord/>" if n_i > 0 else ""
                        alter_tag = f"<alter>{alter}</alter>" if alter != 0 else ""
                        acc_tag = (
                            "<accidental>sharp</accidental>"
                            if alter == 1
                            else "<accidental>flat</accidental>"
                            if alter == -1
                            else ""
                        )
                        tie_tags = ""
                        notations: List[str] = []
                        if ev.tie_start:
                            tie_tags += '<tie type="start"/>'
                            notations.append('<tied type="start"/>')
                        if ev.tie_stop:
                            tie_tags += '<tie type="stop"/>'
                            notations.append('<tied type="stop"/>')
                        if n_i == 0:
                            if ev.slur_start:
                                notations.append('<slur type="start" number="1"/>')
                            if ev.slur_stop:
                                notations.append('<slur type="stop" number="1"/>')
                            artics: List[str] = []
                            if ev.staccato:
                                artics.append("<staccato/>")
                            if ev.accent:
                                artics.append("<accent/>")
                            if artics:
                                notations.append(f"<articulations>{''.join(artics)}</articulations>")
                        notations_xml = f"<notations>{''.join(notations)}</notations>" if notations else ""
                        lyric_xml = (
                            f'<lyric number="1"><syllabic>single</syllabic><text>{escape(ev.lyric)}</text></lyric>'
                            if (n_i == 0 and ev.lyric is not None)
                            else ""
                        )
                        voice_xml.append(
                            f"<note>{chord_tag}<pitch><step>{step}</step>{alter_tag}<octave>{octave}</octave></pitch>"
                            f"<duration>{dur_val}</duration>{tie_tags}<voice>{voice_num}</voice>"
                            f"<type>{xml_type}</type>{acc_tag}{notations_xml}{lyric_xml}</note>"
                        )

            m_chunks.append(f'<measure number="{num_str}"{implicit}>{attr_xml}{"".join(voice_xml)}</measure>')
        part_blocks.append(f'<part id="P{escape(part.id)}">{"".join(m_chunks)}</part>')

    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<score-partwise version="4.0">'
        f"<work><work-title>{escape(title)}</work-title></work>"
        f"<part-list>{part_list}</part-list>"
        f"{''.join(part_blocks)}"
        "</score-partwise>"
    )


# ─── Shared Merge Edge-Case Fixtures ────────────────────────────────────────


def fixture_insert_delete_realignment() -> Dict[str, Tuple[PartSpec, ...]]:
    """Multi-staff score (Soprano + Alto) where Alto has repeated identical rest bars.

    - `ours_insert`: inserts a bar after bar 1 across both staves.
    - `ours_delete`: deletes bar 2 across both staves.
    - `theirs_edit`: edits bar 3 in Alto (staff 2) and bar 4 in Soprano (staff 1).
    """
    s_b1 = measure([note(72, "whole")], key_fifths=0, time_sig=(4, 4), clef="G")
    s_b2 = measure([note(74, "whole")])
    s_b3 = measure([note(76, "whole")])
    s_b4 = measure([note(77, "whole")])

    a_b1 = measure([rest("measure")], key_fifths=0, time_sig=(4, 4), clef="G")
    a_b2 = measure([rest("measure")])
    a_b3 = measure([note(64, "whole")])
    a_b4 = measure([rest("measure")])

    base = (
        PartSpec("1", "Soprano", "G", (s_b1, s_b2, s_b3, s_b4)),
        PartSpec("2", "Alto", "G", (a_b1, a_b2, a_b3, a_b4)),
    )

    s_ins = measure([note(71, "whole")])
    a_ins = measure([rest("measure")])
    ours_insert = (
        PartSpec("1", "Soprano", "G", (s_b1, s_ins, s_b2, s_b3, s_b4)),
        PartSpec("2", "Alto", "G", (a_b1, a_ins, a_b2, a_b3, a_b4)),
    )

    ours_delete = (
        PartSpec("1", "Soprano", "G", (s_b1, s_b3, s_b4)),
        PartSpec("2", "Alto", "G", (a_b1, a_b3, a_b4)),
    )

    s_b4_edit = measure([note(79, "whole")])
    a_b3_edit = measure([note(67, "whole")])
    theirs_edit = (
        PartSpec("1", "Soprano", "G", (s_b1, s_b2, s_b3, s_b4_edit)),
        PartSpec("2", "Alto", "G", (a_b1, a_b2, a_b3_edit, a_b4)),
    )

    return {
        "base": base,
        "ours_insert": ours_insert,
        "ours_delete": ours_delete,
        "theirs_edit": theirs_edit,
    }


def fixture_midpiece_key_time_changes() -> Dict[str, Tuple[PartSpec, ...]]:
    """2-staff score testing mid-piece <KeySig> and <TimeSig> merges & boundary shifts."""
    s1 = measure([note(60, "half"), note(62, "half")], key_fifths=0, time_sig=(4, 4), clef="G")
    s2 = measure([note(64, "half"), note(65, "half")])
    s3 = measure([note(67, "half"), note(69, "half")])
    s4 = measure([note(71, "half"), note(72, "half")])

    b1 = measure([note(48, "whole")], key_fifths=0, time_sig=(4, 4), clef="F")
    b2 = measure([note(50, "whole")])
    b3 = measure([note(52, "whole")])
    b4 = measure([note(48, "whole")])

    base = (
        PartSpec("1", "Soprano", "G", (s1, s2, s3, s4)),
        PartSpec("2", "Bass", "F", (b1, b2, b3, b4)),
    )

    # Branch A adds mid-piece D major KeySig at bar 3 (same notes).
    ours_keysig = (
        PartSpec("1", "Soprano", "G", (s1, s2, measure([note(67, "half"), note(69, "half")], key_fifths=2), s4)),
        PartSpec("2", "Bass", "F", (b1, b2, measure([note(52, "whole")], key_fifths=2), b4)),
    )

    # Branch B edits notes in bar 3 (without touching KeySig).
    theirs_notes = (
        PartSpec("1", "Soprano", "G", (s1, s2, measure([note(66, "half"), note(69, "half")]), s4)),
        PartSpec("2", "Bass", "F", (b1, b2, measure([note(50, "whole")]), b4)),
    )

    # Branch C changes TimeSig to 3/4 at bar 3.
    theirs_timesig = (
        PartSpec("1", "Soprano", "G", (s1, s2, measure([note(67, "half"), note(69, "quarter")], time_sig=(3, 4)), s4)),
        PartSpec("2", "Bass", "F", (b1, b2, measure([note(52, "half"), note(50, "quarter")], time_sig=(3, 4)), b4)),
    )

    # Branch D changes KeySig at bar 3 to F major (conflicts with D major!).
    theirs_clash_keysig = (
        PartSpec("1", "Soprano", "G", (s1, s2, measure([note(67, "half"), note(69, "half")], key_fifths=-1), s4)),
        PartSpec("2", "Bass", "F", (b1, b2, measure([note(52, "whole")], key_fifths=-1), b4)),
    )

    return {
        "base": base,
        "ours_keysig": ours_keysig,
        "theirs_notes": theirs_notes,
        "theirs_timesig": theirs_timesig,
        "theirs_clash_keysig": theirs_clash_keysig,
    }


def fixture_pickup_bars() -> Dict[str, Tuple[PartSpec, ...]]:
    """Pickup (anacrusis) bar fixtures: both existing pickup and newly inserted pickup."""
    # Scenario A: Base already starts with a 1/4 pickup bar with 2 voices.
    p_base = measure(
        [note(67, "quarter")],
        [note(64, "quarter")],
        key_fifths=0,
        time_sig=(4, 4),
        clef="G",
        pickup_len="1/4",
        irregular=True,
    )
    m1_base = measure([note(72, "whole")], [note(60, "whole")])
    m2_base = measure([note(74, "whole")], [note(62, "whole")])

    existing_base = (PartSpec("1", "Voices", "G", (p_base, m1_base, m2_base)),)
    existing_ours = (
        PartSpec(
            "1",
            "Voices",
            "G",
            (
                measure(
                    [note(69, "quarter")],  # edited voice 1 in pickup bar
                    [note(64, "quarter")],
                    key_fifths=0,
                    time_sig=(4, 4),
                    clef="G",
                    pickup_len="1/4",
                    irregular=True,
                ),
                m1_base,
                m2_base,
            ),
        ),
    )
    existing_theirs = (
        PartSpec(
            "1",
            "Voices",
            "G",
            (
                measure(
                    [note(67, "quarter")],
                    [note(62, "quarter")],  # edited voice 2 in pickup bar
                    key_fifths=0,
                    time_sig=(4, 4),
                    clef="G",
                    pickup_len="1/4",
                    irregular=True,
                ),
                m1_base,
                measure([note(76, "whole")], [note(62, "whole")]),
            ),
        ),
    )

    # Scenario B: Base has NO pickup; ours inserts a 1/4 pickup (moving Clef/KeySig/TimeSig
    # into the pickup bar) while theirs edits notes in original bar 1!
    full_m1 = measure([note(60, "half"), note(64, "half")], key_fifths=1, time_sig=(4, 4), clef="G")
    full_m2 = measure([note(67, "whole")])
    insert_base = (PartSpec("1", "Violin", "G", (full_m1, full_m2)),)
    insert_ours = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure([note(62, "quarter")], key_fifths=1, time_sig=(4, 4), clef="G", pickup_len="1/4", irregular=True),
                measure([note(60, "half"), note(64, "half")]),  # header directives moved to pickup
                full_m2,
            ),
        ),
    )
    insert_theirs = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure([note(62, "half"), note(66, "half")], key_fifths=1, time_sig=(4, 4), clef="G"),
                full_m2,
            ),
        ),
    )

    return {
        "existing_base": existing_base,
        "existing_ours": existing_ours,
        "existing_theirs": existing_theirs,
        "insert_base": insert_base,
        "insert_ours": insert_ours,
        "insert_theirs": insert_theirs,
    }


def fixture_multivoice_staves() -> Dict[str, Tuple[PartSpec, ...]]:
    """Single staff with independent Voice 1 (Soprano) and Voice 2 (Alto) lines."""
    m1 = measure(
        [note(72, "half"), note(74, "half")],
        [note(64, "half"), note(65, "half")],
        key_fifths=0,
        time_sig=(4, 4),
        clef="G",
    )
    m2 = measure(
        [note(76, "half"), note(77, "half")],
        [note(67, "half"), note(65, "half")],
    )
    m3 = measure([note(72, "whole")])  # single voice in base

    base = (PartSpec("1", "Soprano/Alto", "G", (m1, m2, m3)),)
    # ours edits Voice 1 in m2 and Voice 1 in m3
    ours = (
        PartSpec(
            "1",
            "Soprano/Alto",
            "G",
            (
                m1,
                measure([note(79, "half"), note(77, "half")], [note(67, "half"), note(65, "half")]),
                measure([note(76, "whole")]),
            ),
        ),
    )
    # theirs edits Voice 2 in m2 and ADDS Voice 2 in m3
    theirs_clean = (
        PartSpec(
            "1",
            "Soprano/Alto",
            "G",
            (
                m1,
                measure([note(76, "half"), note(77, "half")], [note(64, "half"), note(62, "half")]),
                measure([note(72, "whole")], [note(60, "whole")]),
            ),
        ),
    )
    # theirs_conflict ALSO edits Voice 1 in m2 differently
    theirs_conflict = (
        PartSpec(
            "1",
            "Soprano/Alto",
            "G",
            (
                m1,
                measure([note(74, "half"), note(72, "half")], [note(67, "half"), note(65, "half")]),
                m3,
            ),
        ),
    )
    return {
        "base": base,
        "ours": ours,
        "theirs_clean": theirs_clean,
        "theirs_conflict": theirs_conflict,
    }


def fixture_cross_barline_spanners() -> Dict[str, Tuple[PartSpec, ...]]:
    """Cross-barline <Spanner type='Tie'> and <Spanner type='Slur'> repair fixtures."""
    # 1. Tie from bar 1 -> bar 2 (E4 = 64)
    tie_base = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure([note(60, "half"), note(64, "half", tie_start=True)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(64, "half", tie_stop=True), note(67, "half")]),
                measure([note(72, "whole")]),
            ),
        ),
    )
    # ours edits bar 1, removing the tie start
    tie_ours_drop_start = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure([note(60, "half"), note(62, "half")], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(64, "half", tie_stop=True), note(67, "half")]),
                measure([note(72, "whole")]),
            ),
        ),
    )
    # ours edits bar 1, changing tied note pitch from 64 -> 65 while keeping tie_start
    tie_ours_pitch_change = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure([note(60, "half"), note(65, "half", tie_start=True)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(64, "half", tie_stop=True), note(67, "half")]),
                measure([note(72, "whole")]),
            ),
        ),
    )
    # theirs edits bar 2's second note while keeping tie_stop on E4
    tie_theirs_edit_m2 = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure([note(60, "half"), note(64, "half", tie_start=True)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(64, "half", tie_stop=True), note(69, "half")]),
                measure([note(72, "whole")]),
            ),
        ),
    )

    # 2. Slur from bar 1 -> bar 3 (slur_measures=2) while ours inserts a bar after bar 1!
    slur_base = (
        PartSpec(
            "1",
            "Flute",
            "G",
            (
                measure([note(72, "whole", slur_start=True, slur_measures=2)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(74, "whole")]),
                measure([note(76, "whole", slur_stop=True, slur_measures=2)]),
                measure([note(77, "whole")]),
            ),
        ),
    )
    slur_ours_insert = (
        PartSpec(
            "1",
            "Flute",
            "G",
            (
                measure([note(72, "whole", slur_start=True, slur_measures=2)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(73, "whole")]),  # inserted bar inside slur!
                measure([note(74, "whole")]),
                measure([note(76, "whole", slur_stop=True, slur_measures=2)]),
                measure([note(77, "whole")]),
            ),
        ),
    )
    slur_theirs_edit_tail = (
        PartSpec(
            "1",
            "Flute",
            "G",
            (
                measure([note(72, "whole", slur_start=True, slur_measures=2)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(74, "whole")]),
                measure([note(76, "whole", slur_stop=True, slur_measures=2)]),
                measure([note(79, "whole")]),
            ),
        ),
    )
    # Orphaned opening slur: theirs rewrites bar 3 removing slur_stop
    slur_theirs_drop_stop = (
        PartSpec(
            "1",
            "Flute",
            "G",
            (
                measure([note(72, "whole", slur_start=True, slur_measures=2)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(74, "whole")]),
                measure([note(71, "whole")]),
                measure([note(77, "whole")]),
            ),
        ),
    )

    return {
        "tie_base": tie_base,
        "tie_ours_drop_start": tie_ours_drop_start,
        "tie_ours_pitch_change": tie_ours_pitch_change,
        "tie_theirs_edit_m2": tie_theirs_edit_m2,
        "slur_base": slur_base,
        "slur_ours_insert": slur_ours_insert,
        "slur_theirs_edit_tail": slur_theirs_edit_tail,
        "slur_theirs_drop_stop": slur_theirs_drop_stop,
    }


# ─── Shared Semantic Musical Edit Fixtures (Paired .mscx + MusicXML) ────────


def fixture_semantic_transposition() -> Dict[str, Tuple[PartSpec, ...]]:
    """Uniform +2 semitone transposition across bars 1-2 in Soprano (also a clean merge with Bass edit)."""
    def _soprano(shift: int) -> PartSpec:
        return PartSpec(
            "1",
            "Soprano",
            "G",
            (
                measure([note(60 + shift), note(62 + shift), note(64 + shift), note(67 + shift)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(67 + shift), note(64 + shift), note(62 + shift), rest("quarter")]),
                measure([note(60, "whole")]),
            ),
        )

    bass_base = PartSpec(
        "2",
        "Bass",
        "F",
        (
            measure([note(48, "whole")], key_fifths=0, time_sig=(4, 4), clef="F"),
            measure([note(55, "whole")]),
            measure([note(48, "whole")]),
        ),
    )
    bass_edited = PartSpec(
        "2",
        "Bass",
        "F",
        (
            measure([note(48, "whole")], key_fifths=0, time_sig=(4, 4), clef="F"),
            measure([note(53, "whole")]),
            measure([note(48, "whole")]),
        ),
    )
    return {
        "before": (_soprano(0), bass_base),
        "after": (_soprano(2), bass_base),  # +2 semitones across 7 contiguous notes in bars 1-2
        "theirs_bass": (_soprano(0), bass_edited),
    }


def fixture_semantic_chord_revoicing() -> Dict[str, Tuple[PartSpec, ...]]:
    """Simultaneous multi-part chord re-voicing on bar 2 beat 1 (SAT chord inversion / voicing shift)."""
    before = (
        PartSpec(
            "1",
            "Soprano",
            "G",
            (
                measure([note(72, "half"), note(72, "half")], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(72, "half"), note(74, "half")]),
            ),
        ),
        PartSpec(
            "2",
            "Alto",
            "G",
            (
                measure([note(67, "half"), note(67, "half")], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(67, "half"), note(65, "half")]),
            ),
        ),
        PartSpec(
            "3",
            "Tenor",
            "F",
            (
                measure([note(64, "half"), note(64, "half")], key_fifths=0, time_sig=(4, 4), clef="F"),
                measure([note(64, "half"), note(62, "half")]),
            ),
        ),
    )
    after = (
        PartSpec(
            "1",
            "Soprano",
            "G",
            (
                measure([note(72, "half"), note(72, "half")], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(76, "half"), note(74, "half")]),  # C5 -> E5 (+4)
            ),
        ),
        PartSpec(
            "2",
            "Alto",
            "G",
            (
                measure([note(67, "half"), note(67, "half")], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(72, "half"), note(65, "half")]),  # G4 -> C5 (+5)
            ),
        ),
        PartSpec(
            "3",
            "Tenor",
            "F",
            (
                measure([note(64, "half"), note(64, "half")], key_fifths=0, time_sig=(4, 4), clef="F"),
                measure([note(67, "half"), note(62, "half")]),  # E4 -> G4 (+3)
            ),
        ),
    )
    return {"before": before, "after": after}


def fixture_semantic_lyric_pass() -> Dict[str, Tuple[PartSpec, ...]]:
    """Contiguous lyric edit pass across bars 1-2 in Soprano."""
    def _with_lyrics(words: Sequence[str]) -> Tuple[PartSpec, ...]:
        return (
            PartSpec(
                "1",
                "Soprano",
                "G",
                (
                    measure(
                        [
                            note(64, lyric=words[0]),
                            note(65, lyric=words[1]),
                            note(67, lyric=words[2]),
                            note(69, lyric=words[3]),
                        ],
                        key_fifths=0,
                        time_sig=(4, 4),
                        clef="G",
                    ),
                    measure(
                        [
                            note(67, lyric=words[4]),
                            note(65, lyric=words[5]),
                            note(64, "half", lyric=words[6]),
                        ]
                    ),
                ),
            ),
        )

    return {
        "before": _with_lyrics(("la", "da", "di", "da", "oh", "my", "song")),
        "after": _with_lyrics(("rise", "up", "to", "the", "morn", "ing", "light")),
    }


def fixture_semantic_dynamic_articulation_pass() -> Dict[str, Tuple[PartSpec, ...]]:
    """Grouped dynamic + articulation pass across bars 1-3."""
    before = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure([note(64, dynamic="p"), note(65), note(67), note(69)], key_fifths=0, time_sig=(4, 4), clef="G"),
                measure([note(71), note(72), note(71), note(69)]),
                measure([note(67, "whole")]),
            ),
        ),
    )
    after = (
        PartSpec(
            "1",
            "Violin",
            "G",
            (
                measure(
                    [
                        note(64, dynamic="f", staccato=True),
                        note(65, staccato=True),
                        note(67, staccato=True),
                        note(69, accent=True),
                    ],
                    key_fifths=0,
                    time_sig=(4, 4),
                    clef="G",
                ),
                measure(
                    [
                        note(71, dynamic="ff", accent=True),
                        note(72, staccato=True),
                        note(71, staccato=True),
                        note(69, accent=True),
                    ]
                ),
                measure([note(67, "whole", dynamic="mf")]),
            ),
        ),
    )
    return {"before": before, "after": after}


def fixture_semantic_added_removed_part() -> Dict[str, Tuple[PartSpec, ...]]:
    """Multi-part score with a newly added part (Tenor) and a removed part variant."""
    soprano = PartSpec(
        "1",
        "Soprano",
        "G",
        (
            measure([note(72, "whole")], key_fifths=0, time_sig=(4, 4), clef="G"),
            measure([note(74, "whole")]),
        ),
    )
    alto = PartSpec(
        "2",
        "Alto",
        "G",
        (
            measure([note(64, "whole")], key_fifths=0, time_sig=(4, 4), clef="G"),
            measure([note(65, "whole")]),
        ),
    )
    tenor = PartSpec(
        "3",
        "Tenor",
        "F",
        (
            measure([note(55, "whole")], key_fifths=0, time_sig=(4, 4), clef="F"),
            measure([note(53, "whole")]),
        ),
    )
    return {
        "two_parts": (soprano, alto),
        "three_parts": (soprano, alto, tenor),
    }
