"""Engine tests (pytest): the change parser, a real diff and merge through musicdiff, and the HTTP handler.

Scores are built here: tiny MusicXML strings and minimal MuseScore 4 .mscz archives, so no fixture files
are needed. Storage is a local HTTP server on 127.0.0.1.
"""

from __future__ import annotations

import json
import sys
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "api"))
sys.path.insert(0, str(ROOT / "api" / "engine"))

from _engine.core import ENGINE_VERSION, diff_files, merge_files, parse_changes  # noqa: E402
from _engine import transport  # noqa: E402


def musicxml(notes: list[str]) -> str:
    """One part ("Violin"), one 4/4 measure per pitch, each a whole note."""
    measures = "".join(
        f'<measure number="{i + 1}">'
        + ('<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>'
           '<clef><sign>G</sign><line>2</line></clef></attributes>' if i == 0 else "")
        + f'<note><pitch><step>{p[0]}</step><octave>{p[1]}</octave></pitch><duration>4</duration><type>whole</type></note>'
        + "</measure>"
        for i, p in enumerate(notes)
    )
    return ('<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list>'
            '<score-part id="P1"><part-name>Violin</part-name></score-part></part-list>'
            f'<part id="P1">{measures}</part></score-partwise>')


def mxl(path: Path, notes: list[str], inner: str = "score.xml") -> Path:
    """A compressed MusicXML (.mxl) archive."""
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("META-INF/container.xml",
                    '<?xml version="1.0" encoding="UTF-8"?><container><rootfiles>'
                    f'<rootfile full-path="{inner}"/></rootfiles></container>')
        zf.writestr(inner, musicxml(notes))
    return path


def mscx_text(pitches: list[int], title: str = "Test") -> str:
    """Minimal MuseScore 4 .mscx XML: one staff, one whole-note chord per measure."""
    measures = "".join(
        f"<Measure><voice><Chord><durationType>whole</durationType><Note><pitch>{p}</pitch><tpc>14</tpc></Note></Chord></voice></Measure>"
        for p in pitches
    )
    return ('<?xml version="1.0" encoding="UTF-8"?><museScore version="4.20"><Score>'
            f'<metaTag name="workTitle">{title}</metaTag><Part id="1"><Staff id="1"/><trackName>Violin</trackName></Part>'
            f'<Staff id="1">{measures}</Staff></Score></museScore>')


def mscx(path: Path, pitches: list[int], title: str = "Test") -> Path:
    path.write_text(mscx_text(pitches, title), encoding="utf-8")
    return path


def mscz(path: Path, pitches: list[int], title: str = "Test") -> Path:
    """A minimal MuseScore 4 archive: one staff, one whole-note chord per measure."""
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("META-INF/container.xml",
                    '<?xml version="1.0" encoding="UTF-8"?><container><rootfiles>'
                    '<rootfile full-path="score.mscx"/></rootfiles></container>')
        zf.writestr("score.mscx", mscx_text(pitches, title))
    return path


# ─── Change parser ──────────────────────────────────────────────────────────


def test_parse_changes_reads_locations_and_pairs_edits():
    text = "\n".join([
        "--- a.musicxml", "+++ b.musicxml",
        "@@ measure 0, staff 0, beat 0.0 @@", "-(Metadata) title:Old", "+(Metadata) title:New",
        "@@ measure 4b, staff 2, beat 3.0 @@", "+(Note) E4 (half note)",
        "@@ measure 5, staff 1, beat 1 1/2 @@", "-(Note) C4 (quarter note)",
        "@@  @@", "+(Glissando) E4 -> D4",
    ])
    assert parse_changes(text) == [
        {"measure": "0", "staff": 0, "beat": "0.0", "kind": "Metadata", "before": "title:Old", "after": "title:New"},
        {"measure": "4b", "staff": 2, "beat": "3.0", "kind": "Note", "before": None, "after": "E4 (half note)"},
        {"measure": "5", "staff": 1, "beat": "1 1/2", "kind": "Note", "before": "C4 (quarter note)", "after": None},
        {"measure": None, "staff": None, "beat": None, "kind": "Glissando", "before": None, "after": "E4 -> D4"},
    ]


def test_parse_changes_clips_long_text():
    [change] = parse_changes("@@ measure 1, staff 1, beat 1.0 @@\n+(Note) " + "x" * 1000)
    assert len(change["after"]) == 300 and change["after"].endswith("…")


# ─── Real diff and merge (musicdiff) ────────────────────────────────────────


def test_diff_files_finds_the_changed_measure(tmp_path):
    before = tmp_path / "a.musicxml"
    after = tmp_path / "b.musicxml"
    before.write_text(musicxml(["C4", "D4", "E4"]))
    after.write_text(musicxml(["C4", "G4", "E4"]))
    result = diff_files(before, after)
    assert result["engine"] == ENGINE_VERSION and result["cost"] > 0 and not result["truncated"]
    assert result["changes"], result
    assert {c["measure"] for c in result["changes"]} == {"2"}
    assert all(c["staff"] == 1 for c in result["changes"])
    same = diff_files(before, before)
    assert same["cost"] == 0 and same["changes"] == []


def test_merge_files_clean_and_conflicting(tmp_path):
    base = mscz(tmp_path / "base.mscz", [60, 62, 64])
    ours = mscz(tmp_path / "ours.mscz", [61, 62, 64])  # edits measure 1
    theirs = mscz(tmp_path / "theirs.mscz", [60, 62, 65])  # edits measure 3
    clean = merge_files(base, ours, theirs, tmp_path / "merged.mscz")
    assert clean["success"] and clean["conflicts"] == []
    assert (tmp_path / "merged.mscz").exists()

    clash = mscz(tmp_path / "clash.mscz", [59, 62, 64])  # also edits measure 1
    conflict = merge_files(base, ours, clash, tmp_path / "conflict.mscz")
    assert not conflict["success"] and not (tmp_path / "conflict.mscz").exists()
    assert [c["measure_number"] for c in conflict["conflicts"]] == [1]
    assert conflict["conflicts"][0]["layer"] == "notation"


def test_diff_and_merge_files_with_mscx(tmp_path):
    before_xml = tmp_path / "a.musicxml"
    after_xml = tmp_path / "b.musicxml"
    before_xml.write_text(musicxml(["C4", "D4"]))
    after_xml.write_text(musicxml(["C4", "E4"]))
    diff = diff_files(before_xml, after_xml, mscx(tmp_path / "a.mscx", [60, 62], "Old"), mscx(tmp_path / "b.mscx", [60, 64], "New"))
    assert diff["cost"] > 0 and diff["changes"]
    assert diff["metadata"] is not None

    base = mscx(tmp_path / "base.mscx", [60, 62, 64])
    ours = mscx(tmp_path / "ours.mscx", [61, 62, 64])  # edits measure 1
    theirs = mscx(tmp_path / "theirs.mscx", [60, 62, 65])  # edits measure 3
    out = tmp_path / "merged.mscx"
    clean = merge_files(base, ours, theirs, out)
    assert clean["success"] and clean["conflicts"] == [] and out.exists()
    merged_text = out.read_text(encoding="utf-8")
    assert not zipfile.is_zipfile(out) and "<museScore" in merged_text
    assert "<pitch>61</pitch>" in merged_text and "<pitch>65</pitch>" in merged_text

    clash = mscx(tmp_path / "clash.mscx", [59, 62, 64])
    conflict = merge_files(base, ours, clash, tmp_path / "conflict.mscx")
    assert not conflict["success"] and not (tmp_path / "conflict.mscx").exists()
    assert [c["measure_number"] for c in conflict["conflicts"]] == [1]

    resolved_theirs = tmp_path / "resolved_theirs.mscx"
    picked = merge_files(base, ours, clash, resolved_theirs, resolutions={"notation:1:1": "theirs"})
    assert picked["success"] and picked["conflicts"] == [] and resolved_theirs.exists()
    assert "<pitch>59</pitch>" in resolved_theirs.read_text(encoding="utf-8")

    resolved_ours = tmp_path / "resolved_ours.mscx"
    picked_ours = merge_files(base, ours, clash, resolved_ours, resolutions={"notation:1:1": "ours"})
    assert picked_ours["success"] and picked_ours["conflicts"] == [] and resolved_ours.exists()
    assert "<pitch>61</pitch>" in resolved_ours.read_text(encoding="utf-8")


# ─── HTTP handler ───────────────────────────────────────────────────────────


class Storage:
    """A fake Supabase Storage on 127.0.0.1: GET serves files, PUT records uploads."""

    def __init__(self):
        self.files: dict[str, bytes] = {}
        self.uploads: dict[str, bytes] = {}
        self.statuses: dict[str, int] = {}  # path -> forced status (e.g. 403, 409, 500)
        self.redirects: dict[str, str] = {}  # path -> Location
        storage = self

        class Handler(BaseHTTPRequestHandler):
            def _forced(self) -> bool:
                if self.path in storage.redirects:
                    self.send_response(302)
                    self.send_header("location", storage.redirects[self.path])
                    self.end_headers()
                    return True
                if self.path in storage.statuses:
                    self.send_response(storage.statuses[self.path])
                    self.end_headers()
                    return True
                return False

            def do_GET(self):  # noqa: N802
                if self._forced():
                    return
                data = storage.files.get(self.path)
                self.send_response(200 if data is not None else 404)
                self.end_headers()
                self.wfile.write(data or b"")

            def do_PUT(self):  # noqa: N802
                body = self.rfile.read(int(self.headers["content-length"]))
                if self._forced():
                    return
                storage.uploads[self.path] = body
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                return

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def url(self, path: str) -> str:
        return self.base + path


class Engine:
    """Runs one engine handler class on 127.0.0.1 and posts JSON to it."""

    def __init__(self, handler_class):
        self.server = HTTPServer(("127.0.0.1", 0), handler_class)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def post(self, body, secret: str | None = "test-secret"):
        import urllib.error
        import urllib.request
        headers = {"content-type": "application/json"}
        if secret is not None:
            headers["authorization"] = f"Bearer {secret}"
        request = urllib.request.Request(f"http://127.0.0.1:{self.server.server_port}/", data=json.dumps(body).encode(),
                                         method="POST", headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())


@pytest.fixture()
def storage(monkeypatch):
    store = Storage()
    monkeypatch.setenv("ENGINE_SECRET", "test-secret")
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_URL", store.base)
    yield store
    store.server.shutdown()


def load(name: str):
    import importlib.util
    spec = importlib.util.spec_from_file_location(f"engine_{name}", ROOT / "api" / "engine" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_diff_handler_requires_the_secret_and_a_storage_host(storage):
    engine = Engine(load("diff").handler)
    storage.files["/a"] = musicxml(["C4"]).encode()
    storage.files["/b"] = musicxml(["D4"]).encode()
    body = {"before_url": storage.url("/a"), "after_url": storage.url("/b")}
    assert engine.post(body, secret=None)[0] == 404
    assert engine.post(body, secret="wrong")[0] == 404
    status, error = engine.post({"before_url": "https://example.com/a", "after_url": storage.url("/b")})
    assert status == 400 and error["error"]["code"] == "INVALID_REQUEST"
    # A 4xx from Storage is permanent (expired link, missing object); a 5xx is worth retrying.
    status, error = engine.post({"before_url": storage.url("/missing"), "after_url": storage.url("/b")})
    assert status == 422 and error["error"]["code"] == "STORAGE_REJECTED"
    storage.statuses["/down"] = 503
    status, error = engine.post({"before_url": storage.url("/down"), "after_url": storage.url("/b")})
    assert status == 502 and error["error"]["code"] == "STORAGE_UNAVAILABLE"
    # Redirects are refused, even to the same host, so a link can't lead anywhere else.
    storage.redirects["/elsewhere"] = "https://example.com/secret"
    status, error = engine.post({"before_url": storage.url("/elsewhere"), "after_url": storage.url("/b")})
    assert status == 422 and error["error"]["code"] == "STORAGE_REJECTED"

    status, result = engine.post(body)
    assert status == 200 and result["cost"] > 0
    assert result["changes"][0]["measure"] == "1"
    engine.server.shutdown()


def test_merge_handler_uploads_a_clean_merge_and_reports_conflicts(storage, tmp_path):
    engine = Engine(load("merge").handler)
    for name, pitches in {"base": [60, 62], "ours": [61, 62], "theirs": [60, 63], "clash": [59, 62]}.items():
        storage.files[f"/{name}"] = mscz(tmp_path / f"{name}.mscz", pitches).read_bytes()
    body = {"base_url": storage.url("/base"), "ours_url": storage.url("/ours"), "theirs_url": storage.url("/theirs"),
            "upload_url": storage.url("/upload/merged")}
    status, result = engine.post(body)
    assert status == 200 and result["success"] and result["merged"]["size"] > 0
    uploaded = storage.uploads["/upload/merged"]
    assert len(uploaded) == result["merged"]["size"]
    assert zipfile.ZipFile(__import__("io").BytesIO(uploaded)).namelist()

    status, result = engine.post({**body, "theirs_url": storage.url("/clash"), "upload_url": storage.url("/upload/none")})
    assert status == 200 and not result["success"] and result["merged"] is None
    assert result["conflicts"] and "/upload/none" not in storage.uploads
    # The upload path is fresh, so a 409 is a failure, not "already there".
    storage.statuses["/upload/taken"] = 409
    status, error = engine.post({**body, "upload_url": storage.url("/upload/taken")})
    assert status == 422 and error["error"]["code"] == "STORAGE_REJECTED"
    engine.server.shutdown()


def test_merge_handler_preserves_mscx_output(storage, tmp_path):
    engine = Engine(load("merge").handler)
    for name, pitches in {"base": [60, 62], "ours": [61, 62], "theirs": [60, 63]}.items():
        storage.files[f"/{name}"] = mscx(tmp_path / f"{name}.mscx", pitches).read_bytes()
    body = {"base_url": storage.url("/base"), "ours_url": storage.url("/ours"), "theirs_url": storage.url("/theirs"),
            "upload_url": storage.url("/upload/merged.mscx")}
    status, result = engine.post(body)
    assert status == 200 and result["success"] and result["merged"]["size"] > 0
    uploaded = storage.uploads["/upload/merged.mscx"]
    assert not uploaded.startswith(b"PK") and b"<museScore" in uploaded
    assert b"<pitch>61</pitch>" in uploaded and b"<pitch>63</pitch>" in uploaded
    engine.server.shutdown()


def test_unreadable_scores_are_a_422_not_a_crash(storage, tmp_path):
    """A corrupt file won't merge on a retry either, so it must not look like an outage (500)."""
    merge = Engine(load("merge").handler)
    good = mscz(tmp_path / "good.mscz", [60]).read_bytes()
    no_score = tmp_path / "no-score.mscz"
    with zipfile.ZipFile(no_score, "w") as zf:
        zf.writestr("readme.txt", "x")
    for name, data in {"good": good, "junk": b"not a zip", "noscore": no_score.read_bytes()}.items():
        storage.files[f"/{name}"] = data
    for bad in ("/junk", "/noscore"):
        status, error = merge.post({"base_url": storage.url("/good"), "ours_url": storage.url(bad), "theirs_url": storage.url("/good"),
                                    "upload_url": storage.url("/upload/x")})
        assert status == 422 and error["error"]["code"] == "UNREADABLE_SCORE", (bad, error)
        assert "target" in error["error"]["message"]
    merge.server.shutdown()

    diff = Engine(load("diff").handler)
    storage.files["/ok"] = musicxml(["C4"]).encode()
    storage.files["/broken"] = b"<score-partwise><part-list>"
    storage.files["/html"] = b"<html></html>"
    for bad in ("/broken", "/html"):
        status, error = diff.post({"before_url": storage.url(bad), "after_url": storage.url("/ok")})
        assert status == 422 and error["error"]["code"] == "UNREADABLE_SCORE", (bad, error)
    diff.server.shutdown()


def test_handler_rejects_bad_bodies_and_turns_crashes_into_500(storage):
    def boom(body, tmp):
        raise RuntimeError("engine exploded")

    engine = Engine(transport.make_handler(boom))
    status, error = engine.post({})
    assert status == 500 and error["error"]["code"] == "ENGINE_FAILED" and "exploded" in error["error"]["message"]
    engine.server.shutdown()


def test_handler_rejects_a_negative_content_length(storage):
    import http.client
    engine = Engine(load("diff").handler)
    connection = http.client.HTTPConnection("127.0.0.1", engine.server.server_port, timeout=10)
    connection.putrequest("POST", "/")
    connection.putheader("authorization", "Bearer test-secret")
    connection.putheader("content-length", "-1")
    connection.endheaders()
    response = connection.getresponse()
    assert response.status == 413
    engine.server.shutdown()


def test_outputs_have_exactly_the_websites_schema_keys(tmp_path):
    """Mirrors engineDiffSchema and engineConflictSchema in src/lib/engine/schema.ts."""
    before = tmp_path / "a.musicxml"
    after = tmp_path / "b.musicxml"
    before.write_text(musicxml(["C4"]))
    after.write_text(musicxml(["D4"]))
    diff = diff_files(before, after)
    assert set(diff) == {"engine", "cost", "truncated", "changes", "audio", "metadata"} and isinstance(diff["cost"], int)
    assert set(diff["changes"][0]) == {"measure", "staff", "beat", "kind", "before", "after"}

    base = mscz(tmp_path / "base.mscz", [60])
    merged = merge_files(base, mscz(tmp_path / "o.mscz", [61]), mscz(tmp_path / "t.mscz", [59]), tmp_path / "m.mscz")
    assert set(merged) == {"engine", "success", "stats", "conflicts"}
    assert all(isinstance(v, int) for v in merged["stats"].values())
    [conflict] = merged["conflicts"]
    assert set(conflict) == {"layer", "location", "description", "base_summary", "ours_summary", "theirs_summary", "staff_id", "measure_number", "resolution"}
    assert isinstance(conflict["staff_id"], str) and isinstance(conflict["measure_number"], int)


def test_diff_files_and_handler_support_mxl_and_mixed_natives(storage, tmp_path):
    """Plugin commit (.musicxml + .mscx) diffed against web upload (.mxl + .mscz)."""
    before_xml = tmp_path / "plugin.musicxml"
    before_xml.write_text(musicxml(["C4", "D4"]), encoding="utf-8")
    after_mxl = mxl(tmp_path / "web.mxl", ["C4", "E4"])
    before_native = mscx(tmp_path / "plugin.mscx", [60, 62], "Old")
    after_native = mscz(tmp_path / "web.mscz", [60, 64], "New")

    diff = diff_files(before_xml, after_mxl, before_native, after_native)
    assert diff["cost"] > 0 and {c["measure"] for c in diff["changes"]} == {"2"}
    assert diff["metadata"] is not None and diff["metadata"]["available"]

    # An unreadable optional native file must not discard a valid MusicXML notation diff.
    broken_native = tmp_path / "broken.mscz"
    broken_native.write_bytes(b"not a musescore file")
    resilient = diff_files(before_xml, after_mxl, before_native, broken_native)
    assert resilient["cost"] > 0 and resilient["changes"]
    assert resilient["audio"] is None and resilient["metadata"] is None

    engine = Engine(load("diff").handler)
    storage.files["/before.xml"] = before_xml.read_bytes()
    storage.files["/after.mxl"] = after_mxl.read_bytes()
    storage.files["/before.mscx"] = before_native.read_bytes()
    storage.files["/after.mscz"] = after_native.read_bytes()
    bad_mxl = tmp_path / "bad.mxl"
    with zipfile.ZipFile(bad_mxl, "w") as zf:
        zf.writestr("readme.txt", "no score here")
    storage.files["/bad.mxl"] = bad_mxl.read_bytes()

    status, result = engine.post({
        "before_url": storage.url("/before.xml"),
        "after_url": storage.url("/after.mxl"),
        "before_native_url": storage.url("/before.mscx"),
        "after_native_url": storage.url("/after.mscz"),
    })
    assert status == 200 and result["cost"] > 0 and result["changes"]
    assert result["metadata"] is not None

    status, error = engine.post({"before_url": storage.url("/before.xml"), "after_url": storage.url("/bad.mxl")})
    assert status == 422 and error["error"]["code"] == "UNREADABLE_SCORE"
    engine.server.shutdown()


def test_diff_handler_uses_separate_sibling_audiosettings_for_mscx(storage, tmp_path):
    """Plugin commits (.musicxml + .mscx + audiosettings.json) produce audio diffs without colliding."""
    before_xml = tmp_path / "a.musicxml"
    after_xml = tmp_path / "b.musicxml"
    before_xml.write_text(musicxml(["C4"]), encoding="utf-8")
    after_xml.write_text(musicxml(["C4"]), encoding="utf-8")
    before_native = mscx(tmp_path / "a.mscx", [60], "Test")
    after_native = mscx(tmp_path / "b.mscx", [60], "Test")

    audio_before = json.dumps({
        "tracks": [{"partId": "1", "instrumentId": "violin", "out": {"gain": 0.0, "balance": 0.0, "muted": False}}],
    }).encode("utf-8")
    audio_after = json.dumps({
        "tracks": [{"partId": "1", "instrumentId": "violin", "out": {"gain": -6.0, "balance": 0.0, "muted": False}}],
    }).encode("utf-8")

    # Also test cross-format: .mscx + audiosettings.json vs .mscz with embedded audiosettings.json.
    after_mscz = tmp_path / "b.mscz"
    with zipfile.ZipFile(after_mscz, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("META-INF/container.xml",
                    '<?xml version="1.0" encoding="UTF-8"?><container><rootfiles>'
                    '<rootfile full-path="score.mscx"/></rootfiles></container>')
        zf.writestr("score.mscx", mscx_text([60], "Test"))
        zf.writestr("audiosettings.json", audio_after)

    engine = Engine(load("diff").handler)
    storage.files["/a.xml"] = before_xml.read_bytes()
    storage.files["/b.xml"] = after_xml.read_bytes()
    storage.files["/a.mscx"] = before_native.read_bytes()
    storage.files["/b.mscx"] = after_native.read_bytes()
    storage.files["/b.mscz"] = after_mscz.read_bytes()
    storage.files["/a.audio.json"] = audio_before
    storage.files["/b.audio.json"] = audio_after

    status, result = engine.post({
        "before_url": storage.url("/a.xml"),
        "after_url": storage.url("/b.xml"),
        "before_native_url": storage.url("/a.mscx"),
        "after_native_url": storage.url("/b.mscx"),
        "before_audio_settings_url": storage.url("/a.audio.json"),
        "after_audio_settings_url": storage.url("/b.audio.json"),
    })
    assert status == 200
    assert result["audio"] is not None and result["audio"]["available"] is True
    assert result["audio"]["total_changes"] >= 1

    status_mixed, result_mixed = engine.post({
        "before_url": storage.url("/a.xml"),
        "after_url": storage.url("/b.xml"),
        "before_native_url": storage.url("/a.mscx"),
        "after_native_url": storage.url("/b.mscz"),
        "before_audio_settings_url": storage.url("/a.audio.json"),
    })
    assert status_mixed == 200
    assert result_mixed["audio"] is not None and result_mixed["audio"]["available"] is True
    assert result_mixed["audio"]["total_changes"] >= 1
    engine.server.shutdown()


def test_no_configured_secret_means_no_access(monkeypatch):
    monkeypatch.delenv("ENGINE_SECRET", raising=False)
    assert not transport.authorized("Bearer ")
    monkeypatch.setenv("ENGINE_SECRET", "s")
    assert transport.authorized("Bearer s") and not transport.authorized("Bearer t")


def test_vendored_musicdiff_is_loaded_with_custom_extensions(tmp_path):
    """Ensure notation diffs load the vendored musicdiff package (not a global install) with glissando/instrument tracking."""
    import musicdiff
    from musicdiff import DetailLevel

    vendor_root = (ROOT / "api" / "_engine" / "_vendor" / "musicdiff").resolve()
    assert Path(musicdiff.__file__).resolve().parent == vendor_root
    assert DetailLevel.includesGlissandos(DetailLevel.Default)
    assert DetailLevel.includesInstruments(DetailLevel.Default)

    before = tmp_path / "violin.musicxml"
    after = tmp_path / "cello.musicxml"
    before.write_text(musicxml(["C4"]), encoding="utf-8")
    after.write_text(musicxml(["C4"]).replace("<part-name>Violin</part-name>", "<part-name>Cello</part-name>"), encoding="utf-8")
    diff = diff_files(before, after)
    assert diff["cost"] > 0 and any(c["kind"].lower() == "instrument" for c in diff["changes"]), diff
