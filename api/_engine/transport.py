"""HTTP plumbing for the engine functions: auth, JSON in and out, and Storage downloads and uploads.

Only the website calls these functions. It sends `Authorization: Bearer <ENGINE_SECRET>` and short-lived
Storage links, so the functions never hold Storage keys. Links must point at the project's Supabase
host (NEXT_PUBLIC_SUPABASE_URL), so a leaked secret can't turn the function into a fetcher of any URL.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import tempfile
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

MAX_BODY_BYTES = 64 * 1024
MAX_FILE_BYTES = 25 * 1024 * 1024
TIMEOUT_S = 20


class EngineError(Exception):
    """An error with an HTTP status and a stable code for the website's client."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code


def authorized(header: str | None) -> bool:
    """True when the header carries the configured secret. No configured secret means no access."""
    secret = os.environ.get("ENGINE_SECRET", "").strip()
    if not secret:
        return False
    given = (header or "").encode()
    expected = f"Bearer {secret}".encode()
    return hmac.compare_digest(hashlib.sha256(given).digest(), hashlib.sha256(expected).digest())


def _allowed(url: str) -> bool:
    supabase = urlparse(os.environ.get("NEXT_PUBLIC_SUPABASE_URL", "").strip())
    target = urlparse(url)
    if not supabase.netloc or target.netloc != supabase.netloc:
        return False
    return target.scheme == "https" or (target.scheme == "http" and target.hostname in ("127.0.0.1", "localhost"))


def require_url(body: dict[str, Any], key: str, optional: bool = False) -> str | None:
    value = body.get(key)
    if value is None and optional:
        return None
    if not isinstance(value, str) or not _allowed(value):
        raise EngineError(400, "INVALID_REQUEST", f"`{key}` must be a Storage link on the project's Supabase host.")
    return value


def download(url: str, directory: Path, name: str) -> Path:
    """Saves a Storage link to `directory/name`, refusing anything over 25 MB."""
    path = directory / name
    try:
        with urllib.request.urlopen(urllib.request.Request(url), timeout=TIMEOUT_S) as response:  # noqa: S310 (host checked)
            data = response.read(MAX_FILE_BYTES + 1)
    except (urllib.error.URLError, TimeoutError) as error:
        raise EngineError(502, "STORAGE_UNAVAILABLE", f"Couldn't download {name}: {error}") from error
    if len(data) > MAX_FILE_BYTES:
        raise EngineError(413, "FILE_TOO_LARGE", f"{name} is over 25 MB.")
    path.write_bytes(data)
    return path


def upload(url: str, path: Path, content_type: str) -> None:
    """PUTs a file to a Supabase signed upload link (the same request supabase-js uploadToSignedUrl sends)."""
    request = urllib.request.Request(url, data=path.read_bytes(), method="PUT", headers={
        "content-type": content_type, "cache-control": "max-age=3600", "x-upsert": "false",
    })
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_S):  # noqa: S310 (host checked)
            pass
    except urllib.error.HTTPError as error:
        if error.code == 409:
            return  # already uploaded: the path is content-addressed by the caller
        raise EngineError(502, "STORAGE_UNAVAILABLE", f"Couldn't upload the merged file: HTTP {error.code}") from error
    except (urllib.error.URLError, TimeoutError) as error:
        raise EngineError(502, "STORAGE_UNAVAILABLE", f"Couldn't upload the merged file: {error}") from error


Action = Callable[[dict[str, Any], Path], dict[str, Any]]


def make_handler(action: Action) -> type[BaseHTTPRequestHandler]:
    """A Vercel Python handler class for one POST action. Errors come back as {"error": {code, message}}."""

    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: int, payload: dict[str, Any]) -> None:
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("cache-control", "no-store")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _error(self, error: EngineError) -> None:
            self._send(error.status, {"error": {"code": error.code, "message": str(error)}})

        def do_POST(self) -> None:  # noqa: N802 (http.server naming)
            if not authorized(self.headers.get("authorization")):
                self._error(EngineError(404, "NOT_FOUND", "Not found."))
                return
            try:
                length = int(self.headers.get("content-length") or 0)
                if length > MAX_BODY_BYTES:
                    raise EngineError(413, "INVALID_REQUEST", "Request body too large.")
                try:
                    body = json.loads(self.rfile.read(length) or b"{}")
                except json.JSONDecodeError as error:
                    raise EngineError(400, "INVALID_REQUEST", "Body must be JSON.") from error
                if not isinstance(body, dict):
                    raise EngineError(400, "INVALID_REQUEST", "Body must be a JSON object.")
                with tempfile.TemporaryDirectory() as tmp:
                    self._send(200, action(body, Path(tmp)))
            except EngineError as error:
                self._error(error)
            except Exception as error:  # noqa: BLE001 (any engine crash becomes a clean 500 for the website)
                self._error(EngineError(500, "ENGINE_FAILED", f"{type(error).__name__}: {error}"[:300]))

        def do_GET(self) -> None:  # noqa: N802
            self._error(EngineError(404, "NOT_FOUND", "Not found."))

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 (keep request logs quiet)
            return

    return Handler
