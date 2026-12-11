"""Score diff and merge engine: self-contained score diffing and 3-way merging.

- `_engine/musescore/` and `_engine/merge/`: ScoreControl proprietary MuseScore archive diffing & 3-way merging.
- `_engine/_vendor/musicdiff/`: Vendored MIT `musicdiff` 6.0 notation diff core with glissando/instrument extensions.

Not served as a function itself (Vercel skips paths that start with an underscore); the handlers in
api/engine/ import it.
"""
