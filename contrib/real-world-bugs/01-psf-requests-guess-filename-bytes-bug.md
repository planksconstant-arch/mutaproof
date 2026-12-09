# Bug Report & Fix: `psf/requests` — `guess_filename()` Fails to Ignore `<...>` Pseudo-Filenames When `obj.name` Is `bytes`

- **Repository:** `https://github.com/psf/requests`
- **Verified Unfixed On:** `HEAD` commit `3c7baaa` (`2026-10-26`)
- **Affected Code:** `src/requests/utils.py:283-287`
- **Classification:** **Genuine unfixed production code bug** (Python 3 `bytes` element indexing bug; no existing GitHub issue found at time of audit)

## Root Cause

```python
def guess_filename(obj: Any) -> str | None:
    """Tries to guess the filename of the given object."""
    name = getattr(obj, "name", None)
    if name and isinstance(name, (str, bytes)) and name[0] != "<" and name[-1] != ">":
        return os.path.basename(name)
```

Line 286 explicitly accepts `bytes` via `isinstance(name, (str, bytes))`, then checks `name[0] != "<" and name[-1] != ">"`.
In Python 3, indexing a `bytes` object yields an `int` (`b"<stdin>"[0] == 60`, `b"<stdin>"[-1] == 62`). Comparing an `int` against a `str` (`60 != "<"` and `62 != ">"`) **always evaluates to `True`**, making the `<...>` pseudo-filename filter completely dead code for `bytes` names.

## Minimal Reproduction (on `HEAD 3c7baaa`)

```python
from types import SimpleNamespace
from requests.utils import guess_filename

assert guess_filename(SimpleNamespace(name="<stdin>")) is None      # PASS -> None
assert guess_filename(SimpleNamespace(name=b"<stdin>")) is None     # FAILS -> returns b'<stdin>'!
```

## Fix & Verification

See [`01-psf-requests-guess-filename-bytes-bug.patch`](./01-psf-requests-guess-filename-bytes-bug.patch): checks `not name.startswith(b"<") and not name.endswith(b">")` when `isinstance(name, bytes)` (returning `None` consistently with `str` pseudo-filenames while preserving `os.path.basename(b"/tmp/foo.txt") == b"foo.txt"`) and adds regression tests in `tests/test_utils.py`.

Verified via `contrib/real-world-bugs/verify-real-bugs.mjs`:
1. Repro FAILS on unmodified upstream `HEAD 3c7baaa` (`b'<stdin>' != None`).
2. After applying patch: repro PASSES AND upstream `pytest tests/test_utils.py` PASSES 100% (`230 passed, 1 skipped`).
