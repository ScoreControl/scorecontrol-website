"""HTTP plumbing for the engine functions: auth, JSON in and out, and Storage downloads and uploads.

Only the website calls these functions. It sends `Authorization: Bearer <ENGINE_SECRET>` and short-lived
Storage links, so the functions never hold Storage keys. Links must point at the project's Supabase
host (NEXT_PUBLIC_SUPABASE_URL) and redirects are refused, so a leaked secret can't turn the function
into a fetcher of any URL.

Storage answers map to stable codes: a 3xx or 4xx (redirect, expired link, missing object) is STORAGE_REJECTED (422, not
worth retrying); a network error or 5xx is STORAGE_UNAVAILABLE (502, retryable). A file that isn't a readable
score is UNREADABLE_SCORE (422); any other crash is ENGINE_FAILED (500, with the trace in the function logs).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import sys
import tempfile
import traceback
import urllib.error
import urllib.request
import zipfile
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from .core import UnreadableScore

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


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    """Refuses every redirect: Storage links are answered directly, never sent elsewhere."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001, D102
        raise urllib.error.HTTPError(req.full_url, code, f"Redirect refused ({code})", headers, fp)


_opener = urllib.request.build_opener(_NoRedirects)


def _storage_error(error: Exception, what: str) -> EngineError:
    if isinstance(error, urllib.error.HTTPError) and 300 <= error.code < 500:  # refused redirects included
        return EngineError(422, "STORAGE_REJECTED", f"Storage refused {what}: HTTP {error.code}")
    detail = f"HTTP {error.code}" if isinstance(error, urllib.error.HTTPError) else str(error)
    return EngineError(502, "STORAGE_UNAVAILABLE", f"Storage unavailable for {what}: {detail}")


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
        with _opener.open(urllib.request.Request(url), timeout=TIMEOUT_S) as response:  # host checked, no redirects
            data = response.read(MAX_FILE_BYTES + 1)
    except (urllib.error.URLError, TimeoutError) as error:
        raise _storage_error(error, f"the download of {name}") from error
    if len(data) > MAX_FILE_BYTES:
        raise EngineError(413, "FILE_TOO_LARGE", f"{name} is over 25 MB.")
    path.write_bytes(data)
    return path


def download_musicxml(url: str, directory: Path, stem: str) -> Path:
    """Downloads a MusicXML score and gives it the .mxl or .musicxml suffix matching its bytes."""
    raw = download(url, directory, f"{stem}.score")
    ext = ".mxl" if zipfile.is_zipfile(raw) else ".musicxml"
    return raw.rename(directory / f"{stem}{ext}")


def download_native(url: str, directory: Path, stem: str) -> Path:
    """Downloads a MuseScore native score and gives it the .mscz or .mscx suffix matching its bytes."""
    raw = download(url, directory, f"{stem}.native")
    ext = ".mscz" if zipfile.is_zipfile(raw) else ".mscx"
    return raw.rename(directory / f"{stem}{ext}")


def upload(url: str, path: Path, content_type: str) -> None:
    """PUTs a file to a Supabase signed upload link (the same request supabase-js uploadToSignedUrl sends).

    The link is for a fresh path, so any error, a 409 included, means the upload failed.
    """
    request = urllib.request.Request(url, data=path.read_bytes(), method="PUT", headers={
        "content-type": content_type, "cache-control": "max-age=3600", "x-upsert": "false",
    })
    try:
        with _opener.open(request, timeout=TIMEOUT_S):  # host checked, no redirects
            pass
    except (urllib.error.URLError, TimeoutError) as error:
        raise _storage_error(error, "the upload of the merged file") from error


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
                try:
                    length = int(self.headers.get("content-length") or 0)
                except ValueError as error:
                    raise EngineError(400, "INVALID_REQUEST", "Bad content-length.") from error
                if length < 0 or length > MAX_BODY_BYTES:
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
            except UnreadableScore as error:
                self._error(EngineError(422, "UNREADABLE_SCORE", str(error)[:300]))
            except Exception as error:  # noqa: BLE001 (any engine crash becomes a clean 500 for the website)
                traceback.print_exc(file=sys.stderr)  # the full trace goes to the function logs
                self._error(EngineError(500, "ENGINE_FAILED", f"{type(error).__name__}: {error}"[:300]))

        def do_GET(self) -> None:  # noqa: N802
            self._error(EngineError(404, "NOT_FOUND", "Not found."))

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 (keep request logs quiet)
            return

    return Handler
