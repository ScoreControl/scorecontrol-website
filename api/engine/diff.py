"""POST /api/engine/diff: what changed between two score versions. Website-only (ENGINE_SECRET).

Body: {"before_url", "after_url"} (MusicXML Storage links), and optionally {"before_native_url",
"after_native_url"} (.mscz links) for audio and metadata changes. Returns core.diff_files' result.
"""

import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from _engine.core import diff_files  # noqa: E402
from _engine.transport import download, download_musicxml, download_native, make_handler, require_url  # noqa: E402


def run(body: dict[str, Any], tmp: Path) -> dict[str, Any]:
    before = download_musicxml(require_url(body, "before_url"), tmp, "before")
    after = download_musicxml(require_url(body, "after_url"), tmp, "after")
    before_native_url = require_url(body, "before_native_url", optional=True)
    after_native_url = require_url(body, "after_native_url", optional=True)
    before_audio_url = require_url(body, "before_audio_settings_url", optional=True)
    after_audio_url = require_url(body, "after_audio_settings_url", optional=True)
    natives: tuple[Path | None, Path | None] = (None, None)
    if before_native_url and after_native_url:
        # Place each native score in its own directory so sibling audiosettings.json files never collide.
        before_dir = tmp / "before_native"
        after_dir = tmp / "after_native"
        before_dir.mkdir(exist_ok=True)
        after_dir.mkdir(exist_ok=True)
        before_native = download_native(before_native_url, before_dir, "before")
        after_native = download_native(after_native_url, after_dir, "after")
        if before_audio_url:
            download(before_audio_url, before_dir, "audiosettings.json")
        if after_audio_url:
            download(after_audio_url, after_dir, "audiosettings.json")
        natives = (before_native, after_native)
    return diff_files(before, after, *natives)


class handler(make_handler(run)):
    pass
