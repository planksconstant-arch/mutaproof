# Conclave v3 Popular OSS Field Test (`conclave-diff.cjs`)

Executed **December 3, 2026** using the actual zero-dependency standalone executable (`packages/check-diff/dist/conclave-diff.cjs`, `0` runtime npm dependencies) across **6 fresh, widely used OSS repositories** (3 TypeScript/JS + 3 Python, cloned at `HEAD` into `os.tmpdir()/conclave-popular-oss-field-test/`).

Runner script: [run-popular-oss-field-test.ts](./run-popular-oss-field-test.ts) (`pnpm run bench:popular-oss`) · Raw JSON: [popular-oss-field-test-results.json](./popular-oss-field-test-results.json) · Live LLM JSON: [popular-oss-live-agy-results.json](./popular-oss-live-agy-results.json)

---

## 1. 6-Repo Summary Table (`0` False-Positive Bugs, `6/6` Baseline Pass)

| Repository (`HEAD`) | Ecosystem | Target Scope | Baseline | Runner Mode | Cross-File Symbols | Proven Bugs (FP) | Uncaught Faults | Kill Score | Inline Comments | Time |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`honojs/hono`** (`717dc17`) | TypeScript / Vitest 5 (Vite+) | `src/utils/url.ts` *(auto-detect)* | **PASS** | **`warm-vitest`** | `8` | `0` (`0`) | **`1`** *(regex `^...$` anchor strip)* | `83.3%` | `1` | `34.7s` |
| **`pmndrs/zustand`** (`e76346b`) | TypeScript / Vitest 5.1 + React `.tsx` | `src/vanilla.ts` (`tests/basic.test.tsx`) | **PASS** | **`warm-vitest`** | `1` | `0` (`0`) | `0` | `100.0%` | `0` | `33.2s` |
| **`ai/nanoid`** (`ad8bc48`) | JavaScript ESM / `node --test` | `index.js` (`node --test`) | **PASS** | `subprocess` | `4` | `0` (`0`) | **`2`** *(boundary/entropy gaps)* | `66.7%` | `0` | `52.0s` |
| **`urllib3/urllib3`** (`90afd7d`) | Python / `pytest` (`.venv`) | `src/urllib3/util/url.py` | **PASS** | **`warm-pytest`** | `8` | `0` (`0`) | `0` | `100.0%` | `0` | `24.2s` |
| **`encode/httpx`** (`e347fb5`) | Python / `pytest` (`.venv`) | `httpx/_urls.py` | **PASS** | **`warm-pytest`** | `8` | `0` (`0`) | `0` | `100.0%` | `0` | `21.4s` |
| **`Textualize/rich`** (`3a109cc`) | Python / `pytest` *(auto-detect)* | `rich/markup.py` *(auto-detect)* | **PASS** | **`warm-pytest`** | `6` | `0` (`0`) | `0` | `100.0%` | `0` | `16.9s` |

---

## 2. Additional Real Modules, Recent PR Commits & Live LLM Findings

- **`honojs/hono` `src/utils/url.ts:60` (Zero-LLM + Live `--local-agy` `gemini-4-hydrogen-low`):**
  - Stripping `^...$` validation anchors from `label.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/)` kept Hono's `url.test.ts`, `hono.test.ts`, and `mount.test.ts` green (`exit 0`, `warm-vitest`, `8` cross-file symbols).
  - Live `--local-agy` (`162.8s`) confirmed `REAL_GAP`: *"Removing `^` and `$` anchors causes labels containing `':'` anywhere (e.g. `'foo:bar'`) to falsely match as parameter patterns instead of only labels starting with `':'`."*
- **`honojs/hono` `src/utils/cookie.ts` (`warm-vitest`, `5` cross-file symbols):** Caught 2 surviving faults (`killScore: 0.6667`), including line `42` flipping WebCrypto `extractable: false -> true` in `crypto.subtle.importKey(...)` without breaking any of the 51 cookie tests, and `src/utils/body.ts` (`killScore: 0.80`, line `104`).
- **`ai/nanoid` recent PR `#624` (`--diff 055d170~1`, `index.js`):** Scoped strictly to the 3-line PR diff (`for (let i = 0; i < buffer.length; i += GET_RANDOM_LIMIT)`), flagging the surviving loop boundary `i < buffer.length -> i <= buffer.length` (`killScore: 0%`, zero-LLM). Note: running cumulative `--local-agy` calls on cold `node --test` for `nanoid` hit our `180s` script timeout.
- **`urllib3/urllib3` recent bugfix PR `#5344` (`--diff d9f9b0a~1`, `src/urllib3/response.py`):** `warm-pytest` verified `3/3` faults killed (`100%` killScore) against `test/test_response.py`.
- **`encode/httpx` (`httpx/_auth.py`):** `warm-pytest`, `8` cross-file symbols, `6/6` faults killed (`100%` killScore, `0` false positives).
- **`Textualize/rich` (`rich/_ratio.py`):** `warm-pytest`, `3` cross-file symbols, caught surviving boundary fault `if remaining <= 0: -> if remaining < 0:` at line `45` (`killScore: 75%`, `12.0s`, `0` false positives after fixing parameterized `list[int]` container fuzzing).

---

## 3. Real-World Bugs Uncovered in Conclave & Shipped During This Field Test

Running cold against 6 unfamiliar OSS repositories exposed **6 concrete real-world bugs/gaps** in `@conclave/check-diff`, all fixed cleanly in `packages/check-diff/src/`:

1. **Windows `--test` Command Space-Splitting ([cli.ts](../packages/check-diff/src/cli.ts)):** Naive `.split(/\s+/)` split `C:\Program Files\nodejs\node.exe` at `Program`. Replaced with `parseTestCommandString()` supporting quoted tokens and multi-token existing Windows executable paths.
2. **Relative `node_modules/...` Paths in Ancestor-Fallback Mirrors ([ach-engine.ts](../packages/check-diff/src/ach-engine.ts)):** When Windows sandbox cross-temp symlinks fail and mirrors fall back to `.conclave-mirror-w*`, relative `--test` arguments starting with `node_modules/` or `.venv/` failed (`zustand`). Added `resolveToolPathIfAncestorOnly()`.
3. **Vitest 4/5 Compatibility in Warm Runner ([warm-runners.ts](../packages/check-diff/src/warm-runners.ts)):** `zustand` (`vitest@5.1.2`) and `hono` (`vitest@5.0.1`) removed `poolOptions` in Vitest 4+. Warm Vitest runner now detects Vitest major version and uses `{ pool, maxWorkers: 1 }` on Vitest >= 4 while preserving `poolOptions` on Vitest 3.x.
4. **Repo-Local `.venv` Auto-Detection ([warm-runners.ts](../packages/check-diff/src/warm-runners.ts)):** `autoDetectTestRunner()` now checks `.venv/Scripts/python.exe` / `.venv/bin/python` (and `venv/`) before falling back to global Python.
5. **TypeScript Arrow Function Support in Cross-File Context & Fuzzer ([repo-context.ts](../packages/check-diff/src/repo-context.ts), [jittest-fuzzer.ts](../packages/check-diff/src/jittest-fuzzer.ts)):** Added `export const fn = (...) =>` extraction (jumping Hono `crossFileSymbolsResolved` from `0` to `8`).
6. **Strict Type-Contract Discipline in TS & Python Fuzzers ([jittest-fuzzer.ts](../packages/check-diff/src/jittest-fuzzer.ts)):**
   - Prevented the `{ headers, params }` object heuristic from firing on typed `request: Request` parameters (eliminated false positive on `hono/src/utils/url.ts:111`).
   - Suppressed standalone untyped JS `TypeError` contract mismatches (`nanoid/index.js:37`), keeping them strictly for `base` vs `PR` differential checks.
   - Parsed parameterized Python containers (`list[int]`, `dict[str, ...]`) so `list[int]` never receives `[1, "2"]` (eliminated false positive on `rich/_ratio.py:122`).

---

## 4. Honest Remaining Real-World Friction Observed

- **Monorepo workspace installs without `pnpm`/`nub`:** `colinhacks/zod` (`workspace:*` + `nub`) failed `npm install`, so we field-tested `hono`, `zustand`, and `nanoid` instead.
- **Windows App Control on unsigned `.pyd` extensions in temp `.venv`s:** In `urllib3/test/conftest.py` and `httpx/tests/conftest.py`, importing `trustme` -> `cryptography` `_rust.pyd` hit OS App Control policy inside `%TEMP%`, requiring `--noconftest` for targeted unit suites (while `Textualize/rich` ran full auto-detect cleanly with zero flags).
- **Pre-verified 1-click tests on `builtin_semantic` gaps:** Currently `--local-agy` / LLM test synthesis runs on `llm_ach` surviving faults and equivalence triage (`hono/src/utils/url.ts:60` confirmed `REAL_GAP`), while `builtin_semantic` / `syntactic_ast` gaps still emit plain-text `suggestedTest` guidance unless an LLM test-code synthesizer hook is also attached to surviving built-in/AST faults.
