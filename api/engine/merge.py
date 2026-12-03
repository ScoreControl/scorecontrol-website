"""POST /api/engine/merge: 3-way merge of three .mscz versions. Website-only (ENGINE_SECRET).

Body: {"base_url", "ours_url", "theirs_url", "upload_url"}. On a clean merge the merged .mscz is PUT to
`upload_url` (a Supabase signed upload link) and its sha256 and size are returned; with conflicts nothing
is uploaded and `conflicts` lists them.
"""

import hashlib
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from _engine.core import merge_files  # noqa: E402
from _engine.transport import download_native, make_handler, require_url, upload  # noqa: E402


def run(body: dict[str, Any], tmp: Path) -> dict[str, Any]:
    base = download_native(require_url(body, "base_url"), tmp, "base")
    ours = download_native(require_url(body, "ours_url"), tmp, "ours")
    theirs = download_native(require_url(body, "theirs_url"), tmp, "theirs")
    upload_url = require_url(body, "upload_url")
    is_mscx = ours.suffix.lower() == ".mscx"
    output = tmp / ("merged.mscx" if is_mscx else "merged.mscz")
    result = merge_files(base, ours, theirs, output)
    result["merged"] = None
    if result["success"]:
        data = output.read_bytes()
        upload(upload_url, output, "application/xml" if is_mscx else "application/x-musescore")
        result["merged"] = {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
    return result


class handler(make_handler(run)):
    pass
