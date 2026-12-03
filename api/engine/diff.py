"""POST /api/engine/diff: what changed between two score versions. Website-only (ENGINE_SECRET).

Body: {"before_url", "after_url"} (MusicXML Storage links), and optionally {"before_native_url",
"after_native_url"} (.mscz links) for audio and metadata changes. Returns core.diff_files' result.
"""

import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from _engine.core import diff_files  # noqa: E402
from _engine.transport import download, make_handler, require_url  # noqa: E402


def run(body: dict[str, Any], tmp: Path) -> dict[str, Any]:
    before = download(require_url(body, "before_url"), tmp, "before.musicxml")
    after = download(require_url(body, "after_url"), tmp, "after.musicxml")
    before_native_url = require_url(body, "before_native_url", optional=True)
    after_native_url = require_url(body, "after_native_url", optional=True)
    natives = (None, None)
    if before_native_url and after_native_url:
        natives = (download(before_native_url, tmp, "before.mscz"), download(after_native_url, tmp, "after.mscz"))
    return diff_files(before, after, *natives)


class handler(make_handler(run)):
    pass
