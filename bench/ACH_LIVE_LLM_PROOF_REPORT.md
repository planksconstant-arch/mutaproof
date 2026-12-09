# Live End-to-End Open-Source ACH Proof: LLM Semantic Faults + Auto-Verified Regression Tests + `in-toto` v1

- **Model:** `agy:gemini-4-hydrogen-low` (live LLM ACH fault proposer + live LLM equivalence judge, zero mocks)
- **Totals across 3 real OSS repos:** **10** live LLM semantic faults evaluated · **11** proven uncaught faults · **6** mechanically auto-verified 1-click regression tests (PASS on PR, FAIL on injected bug) · **3/3** Ed25519 `in-toto` v1 attestations verified offline.

| Case | Repo | Live LLM Faults | Behavioral + AST | Proven Gaps | **Auto-Verified Tests** | Equiv Filtered | `in-toto` v1 | Time |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `click_f58ca3e8_live_llm` | `pallets/click` | **3** | 3+0 | **6** | **3** | 0 | VALID | 187.6s |
| `click_93ba0075_live_llm` | `pallets/click` | **3** | 1+0 | **3** | **2** | 0 | VALID | 144.7s |
| `itsdangerous_signer_live_llm` | `pallets/itsdangerous` | **4** | 2+8 | **2** | **1** | 0 | VALID | 114.9s |

---

## Sample Rendered PR Comments (With Verified 1-Click Regression Tests)

### `click_f58ca3e8_live_llm`

## Conclave Open-Source ACH Diff Check — ADVISORY: 6 PROVEN UNCAUGHT FAULT(S)

> **Verify, Don't Opine:** Every finding below was **mechanically proven** by injecting the fault into an isolated mirror and confirming `C:\Users\NAMISH\AppData\Local\Programs\Python\Python310\python.exe -c import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_utils/test_sentinel.py"]))` **still passed green** (`exit 0`).

| Metric | Value |
| :--- | :--- |
| **Mode** | `advisory (non-blocking)` |
| **Test Runner** | `C:\Users\NAMISH\AppData\Local\Programs\Python\Python310\python.exe -c import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_utils/test_sentinel.py"]))` (baseline: PASS in 2.1s) |
| **Effective Kill Score** | **0.0%** (`0/6` non-equivalent faults caught; threshold `75%`) |
| **Verified Regression Tests** | **3** auto-verified (passed on PR, failed on injected bug) |
| **Noise Filtered** | `0` syntax-invalid discarded · `0` equivalent/cosmetic filtered |
| **Fault Sources** | ACH LLM: `0/3` · Behavioral: `0/3` · AST Diff: `0/0` |
| **Speed** | `187.6s` total (`2` reusable workers, zero per-mutant repo copies) |

### Proven Uncaught Faults (Tests Stayed Green When These Bugs Were Injected)

<details open><summary><b>[HIGH]</b> <code>src/click/_utils.py:24</code> — __deepcopy__ returns the underlying object() value instead of the Sentinel enum member, breaking identity checks (copy.deepcopy(UNSET) is UNSET). (<code>identity_or_copy</code>, <code>llm_ach</code>) · <b>VERIFIED REGRESSION TEST</b></summary>

```diff
-     def __deepcopy__(self, memo: dict[int, t.Any]) -> Sentinel:
-         return self
+     def __deepcopy__(self, memo: dict[int, t.Any]) -> Sentinel:
+         return self.value
```
**Suggested regression test:** Verify copy.deepcopy(UNSET) and copy.deepcopy(FLAG_NEEDS_VALUE) preserve identity.

**Verified 1-Click Regression Test** *(mechanically executed: PASS on PR, FAIL on injected bug)*:
```python
import copy
from click._utils import FLAG_NEEDS_VALUE, UNSET


def test_ach_regression():
    assert copy.deepcopy(UNSET) is UNSET
    assert copy.deepcopy(FLAG_NEEDS_VALUE) is FLAG_NEEDS_VALUE
```
</details>

<details open><summary><b>[HIGH]</b> <code>src/click/_utils.py:21</code> — __copy__ returns the underlying object() value instead of the Sentinel enum member, breaking identity checks (copy.copy(UNSET) is UNSET). (<code>identity_or_copy</code>, <code>llm_ach</code>) · <b>VERIFIED REGRESSION TEST</b></summary>

```diff
-     def __copy__(self) -> Sentinel:
-         return self
+     def __copy__(self) -> Sentinel:
+         return self.value
```
**Suggested regression test:** Verify copy.copy(UNSET) preserves identity with UNSET and copy.copy(FLAG_NEEDS_VALUE) preserves identity with FLAG_NEEDS_VALUE.

**Verified 1-Click Regression Test** *(mechanically executed: PASS on PR, FAIL on injected bug)*:
```python
import copy
from click._utils import FLAG_NEEDS_VALUE, UNSET


def test_ach_regression():
    assert copy.copy(UNSET) is UNSET
    assert copy.copy(FLAG_NEEDS_VALUE) is FLAG_NEEDS_VALUE
```
</details>

<details open><summary><b>[HIGH]</b> <code>src/click/_utils.py:22</code> — Corrupts def __copy__ to return a fresh instance instead of preserving singleton identity (`self`). (<code>identity_or_copy</code>, <code>builtin_semantic</code>)</summary>

```diff
-     def __copy__(self) -> Sentinel:
-         return self
+     def __copy__(self) -> Sentinel:
+         return object.__new__(type(self))
```
**Suggested regression test:** Assert `copy.copy(obj) is obj` and `copy.deepcopy(obj) is obj`.
</details>

<details open><summary><b>[HIGH]</b> <code>src/click/_utils.py:27</code> — __reduce_ex__ attempts to reconstruct Sentinel by calling Sentinel(self.name) instead of getattr(Sentinel, self.name), which raises ValueError during unpickling. (<code>identity_or_copy</code>, <code>llm_ach</code>) · <b>VERIFIED REGRESSION TEST</b></summary>

```diff
-     def __reduce_ex__(self, protocol: object) -> tuple[t.Any, ...]:
-         return getattr, (self.__class__, self.name)
+     def __reduce_ex__(self, protocol: object) -> tuple[t.Any, ...]:
+         return self.__class__, (self.name,)
```
**Suggested regression test:** Verify pickle.loads(pickle.dumps(UNSET)) succeeds and preserves identity with UNSET across protocols.

**Verified 1-Click Regression Test** *(mechanically executed: PASS on PR, FAIL on injected bug)*:
```python
import pickle
from click._utils import FLAG_NEEDS_VALUE, UNSET


def test_ach_regression():
    for protocol in range(pickle.HIGHEST_PROTOCOL + 1):
        assert pickle.loads(pickle.dumps(UNSET, protocol=protocol)) is UNSET
        assert (
            pickle.loads(pickle.dumps(FLAG_NEEDS_VALUE, protocol=protocol))
            is FLAG_NEEDS_VALUE
        )
```
</details>

<details open><summary><b>[HIGH]</b> <code>src/click/_utils.py:25</code> — Corrupts def __deepcopy__ to return a fresh instance instead of preserving singleton identity (`self`). (<code>identity_or_copy</code>, <code>builtin_semantic</code>)</summary>

```diff
-     def __deepcopy__(self, memo: dict[int, t.Any]) -> Sentinel:
-         return self
+     def __deepcopy__(self, memo: dict[int, t.Any]) -> Sentinel:
+         return object.__new__(type(self))
```
**Suggested regression test:** Assert `copy.copy(obj) is obj` and `copy.deepcopy(obj) is obj`.
</details>

<details open><summary><b>[HIGH]</b> <code>src/click/_utils.py:28</code> — Corrupts `def __reduce_ex__` pickle reconstruction so unpickled values lose original type/identity. (<code>identity_or_copy</code>, <code>builtin_semantic</code>)</summary>

```diff
-     def __reduce_ex__(self, protocol: object) -> tuple[t.Any, ...]:
-         return getattr, (self.__class__, self.name)
+     def __reduce_ex__(self, protocol: object) -> tuple[t.Any, ...]:
+         return (object, ())
```
**Suggested regression test:** Assert `pickle.loads(pickle.dumps(obj)) is obj` (or equals original value).
</details>


### `click_93ba0075_live_llm`

## Conclave Open-Source ACH Diff Check — ADVISORY: 3 PROVEN UNCAUGHT FAULT(S)

> **Verify, Don't Opine:** Every finding below was **mechanically proven** by injecting the fault into an isolated mirror and confirming `C:\Users\NAMISH\AppData\Local\Programs\Python\Python310\python.exe -c import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_termui.py"]))` **still passed green** (`exit 0`).

| Metric | Value |
| :--- | :--- |
| **Mode** | `advisory (non-blocking)` |
| **Test Runner** | `C:\Users\NAMISH\AppData\Local\Programs\Python\Python310\python.exe -c import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_termui.py"]))` (baseline: PASS in 4.0s) |
| **Effective Kill Score** | **25.0%** (`1/4` non-equivalent faults caught; threshold `75%`) |
| **Verified Regression Tests** | **2** auto-verified (passed on PR, failed on injected bug) |
| **Noise Filtered** | `0` syntax-invalid discarded · `0` equivalent/cosmetic filtered |
| **Fault Sources** | ACH LLM: `1/3` · Behavioral: `0/1` · AST Diff: `0/0` |
| **Speed** | `144.7s` total (`2` reusable workers, zero per-mutant repo copies) |

### Proven Uncaught Faults (Tests Stayed Green When These Bugs Were Injected)

<details open><summary><b>[HIGH]</b> <code>src/click/termui.py:94</code> — Checks stdout instead of stderr (and vice versa) when deciding whether to strip ANSI codes from the prompt. (<code>boundary_or_condition</code>, <code>llm_ach</code>) · <b>VERIFIED REGRESSION TEST</b></summary>

```diff
-     stream = sys.stderr if err else sys.stdout
+     stream = sys.stdout if err else sys.stderr
```
**Suggested regression test:** Verify _readline_prompt checks sys.stderr when err=True and sys.stdout when err=False.

**Verified 1-Click Regression Test** *(mechanically executed: PASS on PR, FAIL on injected bug)*:
```python
import sys
from click import _compat
from click.termui import _readline_prompt


def test_ach_regression(monkeypatch):
    seen_streams = []

    def fake_should_strip(stream, color=None):
        seen_streams.append(stream)
        return stream is sys.stderr

    monkeypatch.setattr(_compat, "should_strip_ansi", fake_should_strip)
    received = []
    _readline_prompt(lambda t: (received.append(t), "ok")[1], "\x1b[31mhi\x1b[0m", err=True)
    assert seen_streams == [sys.stderr]
    assert received == ["hi"]
```
</details>

<details open><summary><b>[HIGH]</b> <code>src/click/termui.py:98</code> — Calls strip_ansi(text) without assigning its return value, leaving ANSI escape sequences in the prompt. (<code>return_value_corruption</code>, <code>llm_ach</code>) · <b>VERIFIED REGRESSION TEST</b></summary>

```diff
-     if _compat.should_strip_ansi(stream, resolve_color_default()):
-         text = strip_ansi(text)
+     if _compat.should_strip_ansi(stream, resolve_color_default()):
+         strip_ansi(text)
```
**Suggested regression test:** Verify _readline_prompt actually strips ANSI escape sequences when should_strip_ansi returns True.

**Verified 1-Click Regression Test** *(mechanically executed: PASS on PR, FAIL on injected bug)*:
```python
from click import _compat
from click.termui import _readline_prompt


def test_ach_regression(monkeypatch):
    monkeypatch.setattr(_compat, "should_strip_ansi", lambda stream, color=None: True)
    received = []
    _readline_prompt(lambda t: (received.append(t), "ok")[1], "\x1b[32mhi\x1b[0m", err=False)
    assert received == ["hi"]
```
</details>

<details open><summary><b>[HIGH]</b> <code>src/click/termui.py:99</code> — Bypasses `strip_ansi(...)` sanitization and passes raw unescaped input `text` through. (<code>sanitization_bypass</code>, <code>builtin_semantic</code>)</summary>

```diff
-         text = strip_ansi(text)
+         text = text
```
**Suggested regression test:** Pass hostile/unnormalized input (ANSI escapes, HTML tags, or unnormalized paths) and assert `strip_ansi` transformed it.
</details>


### `itsdangerous_signer_live_llm`

## Conclave Open-Source ACH Diff Check — ADVISORY: 2 PROVEN UNCAUGHT FAULT(S)

> **Verify, Don't Opine:** Every finding below was **mechanically proven** by injecting the fault into an isolated mirror and confirming `C:\Users\NAMISH\AppData\Local\Programs\Python\Python310\python.exe -c import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_itsdangerous/test_signer.py"]))` **still passed green** (`exit 0`).

| Metric | Value |
| :--- | :--- |
| **Mode** | `advisory (non-blocking)` |
| **Test Runner** | `C:\Users\NAMISH\AppData\Local\Programs\Python\Python310\python.exe -c import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_itsdangerous/test_signer.py"]))` (baseline: PASS in 2.0s) |
| **Effective Kill Score** | **85.7%** (`12/14` non-equivalent faults caught; threshold `75%`) |
| **Verified Regression Tests** | **1** auto-verified (passed on PR, failed on injected bug) |
| **Noise Filtered** | `2` syntax-invalid discarded · `0` equivalent/cosmetic filtered |
| **Fault Sources** | ACH LLM: `3/4` · Behavioral: `2/2` · AST Diff: `7/8` |
| **Speed** | `114.9s` total (`2` reusable workers, zero per-mutant repo copies) |

### Proven Uncaught Faults (Tests Stayed Green When These Bugs Were Injected)

<details open><summary><b>[HIGH]</b> <code>src/itsdangerous/signer.py:70</code> — String secret keys are not treated as single keys and are instead iterated character-by-character into single-character keys. (<code>boundary_or_condition</code>, <code>llm_ach</code>) · <b>VERIFIED REGRESSION TEST</b></summary>

```diff
-     if isinstance(secret_key, (str, bytes)):
+     if isinstance(secret_key, bytes):
```
**Suggested regression test:** Verify that passing a str secret_key to Signer produces a single-element secret_keys list.

**Verified 1-Click Regression Test** *(mechanically executed: PASS on PR, FAIL on injected bug)*:
```python
from itsdangerous.signer import Signer

def test_ach_regression():
    signer = Signer("my-secret-key")
    assert signer.secret_keys == [b"my-secret-key"]
```
</details>

<details open><summary><b>[HIGH]</b> <code>src/itsdangerous/signer.py:153</code> — AST diff mutation (equality_inversion): `is not` -> `is` (<code>syntactic_ast</code>, <code>syntactic_ast</code>)</summary>

```diff
- if salt is not None:
+ if salt is None:
```
**Suggested regression test:** Add a boundary assertion covering line 153 (`is not` vs `is`).
</details>

