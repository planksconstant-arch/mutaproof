# Conclave v3 Live Proof: Automated Bug Catching (`PROVEN_PRODUCTION_BUG`) + Mechanically Verified 1-Click Fixes (`VERIFIED_FIX`)

Reproducible script: [`bench/run-jittest-live-proof.ts`](./run-jittest-live-proof.ts) · Raw JSON: [`bench/jittest-live-proof-results.json`](./jittest-live-proof-results.json)

Every bug below was **automatically discovered and reproduced on unmodified upstream `HEAD`** (zero human hints), paired with a live LLM fix (`agy:gemini-4-hydrogen-low`), and **mechanically verified** inside an isolated mirror: *(1) repro FAILS on unmodified HEAD → (2) repro PASSES after fix → (3) upstream `pytest` suite PASSES 100%*.

| Famous Upstream Repo | File | Proven Bugs Found | **Mechanically Verified 1-Click Fixes** | Inline PR Comments | Time |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `psf/requests (HEAD 3c7baaa)` | `src/requests/utils.py` | **1** | **1** | 1 | 40.3s |
| `jmespath/jmespath.py (HEAD 2812594)` | `jmespath/functions.py` | **2** | **2** | 2 | 90.4s |

## `psf/requests (HEAD 3c7baaa)` — `src/requests/utils.py`

- **Line 283** (`deterministic_probe`): Python 3 `bytes` indexing compared against `str` in `guess_filename()`
  - **Observed error on unmodified HEAD:** `AssertionError: str returned None but bytes returned b'<stdin>'`
  - **Verified 1-Click Fix** *(repro PASSES + upstream pytest PASSES)*: Use 1-element slicing and check against both str and bytes angle-bracket literals so bytes pseudo-filenames are ignored like str ones.

```suggestion
    if name and isinstance(name, (str, bytes)) and name[:1] not in ("<", b"<") and name[-1:] not in (">", b">"):
```

## `jmespath/jmespath.py (HEAD 2812594)` — `jmespath/functions.py`

- **Line 214** (`deterministic_probe`): Unguarded `in` substring check on `str` crashes with `TypeError` in `_func_contains()`
  - **Observed error on unmodified HEAD:** `TypeError: 'in <string>' requires string as left operand, not int`
  - **Verified 1-Click Fix** *(repro PASSES + upstream pytest PASSES)*: Return False when subject is a string and search is not a string to prevent TypeError on `in`.

```suggestion
    def _func_contains(self, subject, search):
        if isinstance(subject, str) and not isinstance(search, str):
            return False
        return search in subject
```

- **Line 215** (`active_fuzzer`): Unhandled TypeError in _func_contains() on edge-case input ('foobar', None)
  - **Observed error on unmodified HEAD:** `TypeError: 'in <string>' requires string as left operand, not NoneType`
  - **Verified 1-Click Fix** *(repro PASSES + upstream pytest PASSES)*: Catch TypeError when `search` is not a valid operand for `in` (such as `None` with a string `subject`) and return `False` instead of crashing.

```suggestion
    def _func_contains(self, subject, search):
        try:
            return search in subject
        except TypeError:
            return False
```
