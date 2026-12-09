# Conclave v5.0 — SOTA Upgrade, v4→v5 Ablation & Strictly Frozen Held-Out Validation Set v3

**Generated:** 2026-12-09  
**Frozen Conclave v5.0 Standalone Bundle:** `packages/check-diff/dist/conclave-diff.cjs` (`3.63 MB`, `0` runtime deps)  
**Frozen Bundle SHA-256:** `4FA823E463AD128B67A6C5C1E3FB9457EC84FB8C81F51F3CAD8814CB0549EF8C`  
**Unit Test Suite:** `23 / 23` PASS (`0` lint violations across `25` source files)  
**Scripts & Raw Data:**
- Held-Out v3 Harness: [`bench/run-held-out-v3.ts`](./run-held-out-v3.ts) → Raw JSON: [`bench/held-out-v3-results.json`](./held-out-v3-results.json)
- v4.0 → v5.0 Ablation on v2: [`bench/run-held-out-v2.ts`](./run-held-out-v2.ts) → Raw JSON: [`bench/v5-ablation-on-v2-results.json`](./v5-ablation-on-v2-results.json)
- Prior Frozen v4.0 & StrykerJS H2H: [`bench/V4_BENCHMARK_AND_STRYKER_H2H_REPORT.md`](./V4_BENCHMARK_AND_STRYKER_H2H_REPORT.md)

---

## 1. What Changed in Conclave v5.0 (Addressing Every Previously Audited Drawback)

Conclave v5.0 directly addresses all engineering gaps exposed by Held-Out v2 and our drawback audit while keeping `0` runtime dependencies:

1. **Function-Scoped Base-Revert Oracle (`spliceSingleFunctionToBase` in `jittest-fuzzer.ts`):** Previously, the Base-Revert Oracle reverted the entire PR file to `git base`, which missed a silent bug if the same file also contained a well-tested new feature. v5.0 splices ONLY the single diverging function back to `git base` (via TypeScript AST for TS/JS and Python `ast` for `.py`), preserving sibling tested features in mixed-PR files.
2. **Bundler-Style Extensionless TS Imports + Non-`type` Type-Only Imports (`buildLocalTsTranspileCache` + Node `module.registerHooks`):** Fixes `unjs/ufo` and Vite/Nuxt/Next TypeScript repos where `./parse` omits `.ts` and `import { QueryValue } from "./query"` omits the `type` keyword. Pre-transpiles reachable local relative `.ts`/`.tsx`/`.mts` graphs in-memory via bundled `ts.transpileModule` (`verbatimModuleSyntax: false`) and serves them via Node's native `resolve` + `load` hooks with zero repo modifications.
3. **CommonJS `module.exports` Differential Fuzzing + Untyped JS Anti-FP:** Discovers `module.exports = { ... }` / `exports.foo = ...` targets, invokes via `createRequire`, and filters untyped JS contract mismatches (`Cannot create property` / `Cannot read properties of null|undefined`).
4. **Python `%` String-Formatting Anti-FP & 1-Hop Private Helper Tracing:** Eliminates the `dateutil/easter.py` `y % 19` unannotated `TypeError` false positive and traces 1-hop callers of modified private `_helper()` functions and module constants.
5. **Go & Rust Diff-Scoped Structural Mutators (`extractGoRustDiffScopedMutants`):** Diff-scoped boundary, logical, negation, and return-value mutators for `.go` and `.rs` files (comment/string/Rust generic `Vec<T>` safe), plus stateful/auth/DB `.where`/`.filter`/`.limit` and auth-guard behavioral fault classes.
6. **Zero-Copy Sparse Overlay Mirrors + Adaptive Wall-Clock Budget (`--time-budget-ms`) + Graceful Python `--noconftest` Baseline Auto-Recovery:** Junctions untouched top-level directories at depth 0 for large monorepos, caps slow test suites cleanly without hanging, and auto-recovers broken `conftest.py` baselines on Windows/cold clones with actionable `baselineFailureReason`.
7. **Expanded Test Verifiers (`tape`, `mocha`, external `vitest`/`jest` CLI, `go test`, `cargo test`) & Two-Job Container-Hardened Fork-PR CI Workflow:** `.github/workflows/conclave-diff.yml` + `docs/THREAT_MODEL.md` isolate PR code execution inside `node:22-bookworm-slim` (`--pids-limit=256 --memory=2g`, `contents: read` only, no secrets), passing only a sanitized JSON artifact to the same-repo publisher job.

---

## 2. Strictly Frozen Held-Out Validation Set v3 (4 Brand-New Untouched Repos, `N = 24`)

**Strict Scientific Discipline:**
- `packages/check-diff/src/` and `packages/check-diff/dist/conclave-diff.cjs` were **strictly frozen** at SHA-256 `4FA823E463AD128B67A6C5C1E3FB9457EC84FB8C81F51F3CAD8814CB0549EF8C` before running Conclave on any Held-Out v3 repo.
- **4 completely untouched iconic OSS repos** (never touched in v1, v2, or any prior session; 18 previously touched repos excluded):
  1. `python-semver/python-semver` (`HEAD 00cc578`) — Python `pytest`, `src/` layout, broken Windows symlink `tests/coerce.py` in `conftest.py` (live test of v5.0 `--noconftest` auto-recovery!)
  2. `alecthomas/voluptuous` (`HEAD 92c6baf`) — Python `pytest` schema validation library
  3. `unjs/pathe` (`HEAD bc7477a`) — TypeScript with bundler-style **extensionless relative imports** + Vitest 3
  4. `validatorjs/validator.js` (`HEAD 9ff3424`) — JavaScript + **Mocha** (`@babel/register`)
- **Balanced `N = 24` design:** `12` green-CI silent bugs (**including 3 Mixed-PR files** with 1 tested feature + 1 silent bug in the SAME file) + `6` clean refactors + `6` well-tested intentional features.
- **ZERO post-hoc engine edits** after running Held-Out v3. Every miss and every audited signature is reported raw.

### 2.1 Phase A — Strictly Frozen v5.0 Zero-LLM Results (`N = 24`)

| Metric | TP | FP (Refactor / Feature) | FN | TN | Precision | Recall | F1 | FP Rate |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Any Proven Signal (Bugs + Gaps)** | **11** | **0** (`0 / 0`) | 1 | 12 | **100.0%** | **91.7%** | **0.9565** | **0.0%** |
| **Inline Comment Alerting (`--max-comments 3`)** | **6** | **0** (`0 / 0`) | 6 | 12 | **100.0%** | **50.0%** | **0.6667** | **0.0%** |
| **Strict Bug Detection (Raw)** | 2 | **0** (`0 / 0`) | 10 | 12 | 100.0% | 16.7% | 0.2857 | **0.0%** |
| **Strict Bug Detection (Manually Audited)** | **1** | **0** (`0 / 0`) | 11 | 12 | **100.0%** | **8.3%** | **0.1538** | **0.0%** |

- **Baselines Passed:** **`24 / 24` (`100.0%`)**, including **`6 / 6` live `--noconftest` auto-recoveries** on `python-semver` (which failed normal `pytest` due to its Windows `tests/coerce.py` symlink).
- **Median / P95 Zero-LLM Wall Time:** **`16.2s` median** / `41.0s` P95 (`1.7s–6.1s` on `python-semver`, `9.9s–25.5s` on `pathe`, `16.2s–34.3s` on `validator` Mocha, `4.0s–50.3s` on `voluptuous`).
- **Clean PR Silence:** **`0 / 12` (`0.0%`) False Positives** across ALL 6 clean refactors AND ALL 6 well-tested intentional features on all 4 untouched repos.
- **Mixed-PR File Isolation (`3 / 3` caught):** All 3 mixed-PR files (`sv-bug-3`, `vol-bug-3`, `pathe-bug-3`) were caught while preserving their sibling tested features. On `pathe-bug-3` (`src/utils.ts`), the new **Function-Scoped Base-Revert Oracle** reverted ONLY `reverseResolveAlias()` while keeping the tested `filename()` feature intact, proving the silent bug with zero LLM and emitting a **verified 1-click regression test** (`verifiedTestsCount: 1`).

#### Honest Manual Audit Notes on Phase A (No Uncredited Crashes!)
- **`pathe-bug-3` (`src/utils.ts`):** `differential_behavior_drift` (`verifiedTestsCount: 1`) genuinely proved our injected `reverseResolveAlias` bug via Function-Scoped Base-Revert. However, `active_fuzzer` also emitted `TypeError: aliases[key]?.startsWith is not a function` caused by passing a generic object fixture `{ headers: {} }` to a `Record<string, string>` parameter — NOT our injected bug. In the manually audited table above, we **exclude** that unrelated `active_fuzzer` crash from Audited Strict Bug Detection (`2/12 -> 1/12`), while `pathe-bug-3` remains a genuine verified TP via `differential_behavior_drift`.
- **`val-bug-1` (`validatorjs/validator.js`, `src/lib/toBoolean.js`):** Missed (`FN`, `0` bugs / `0` gaps). `validator.js` uses ESM `import`/`export` syntax inside `.js` files without `"type": "module"` in `package.json`, compiled at test time via `@babel/register`. Node's native loader without Babel cannot directly import `.js` Babel-ESM files in `runTsFuzzPass`, leaving `val-bug-1` uncovered by the fuzzer.

#### Per-Case Phase A Breakdown (`N = 24`)

| Case ID | Repo | Category | Baseline | Bugs | Gaps (Categories) | Verified Tests | Inline Comments | Time | Audit |
| :--- | :--- | :--- | :---: | :---: | :--- | :---: | :---: | :---: | :--- |
| `sv-bug-1` | `python-semver` | BUGGY | PASS *(auto-noconftest)* | 0 | 1 (`return_value_corruption`) | 0 | 0 | `2.6s` | TP (gap) |
| `sv-bug-2` | `python-semver` | BUGGY | PASS *(auto-noconftest)* | 0 | 1 (`syntactic_ast`) | 0 | 0 | `2.3s` | TP (gap) |
| `sv-bug-3` | `python-semver` | BUGGY *(mixed-PR)* | PASS *(auto-noconftest)* | 0 | 1 (`return_value_corruption`) | 0 | 0 | `2.8s` | TP (mixed-PR gap) |
| `sv-clean-1` | `python-semver` | REFACTOR | PASS *(auto-noconftest)* | 0 | 0 | 0 | 0 | `1.7s` | TN |
| `sv-clean-2` | `python-semver` | REFACTOR | PASS *(auto-noconftest)* | 0 | 0 | 0 | 0 | `1.8s` | TN |
| `sv-feat-1` | `python-semver` | TESTED_FEATURE | PASS *(auto-noconftest)* | 0 | 0 | 0 | 0 | `6.1s` | TN |
| `vol-bug-1` | `voluptuous` | BUGGY | PASS | 0 | 1 (`return_value_corruption`) | 0 | 0 | `50.3s` | TP (gap) |
| `vol-bug-2` | `voluptuous` | BUGGY | PASS | 0 | 1 (`syntactic_ast`) | 0 | 1 | `29.8s` | TP (inline gap) |
| `vol-bug-3` | `voluptuous` | BUGGY *(mixed-PR)* | PASS | 0 | 2 (`exception`, `syntactic_ast`) | 0 | 2 | `41.0s` | TP (mixed-PR inline) |
| `vol-clean-1` | `voluptuous` | REFACTOR | PASS | 0 | 0 | 0 | 0 | `4.0s` | TN |
| `vol-feat-1` | `voluptuous` | TESTED_FEATURE | PASS | 0 | 0 | 0 | 0 | `5.2s` | TN |
| `vol-feat-2` | `voluptuous` | TESTED_FEATURE | PASS | 0 | 0 | 0 | 0 | `22.4s` | TN |
| `pathe-bug-1` | `unjs/pathe` | BUGGY | PASS | 1 | 1 (`differential_behavior_drift`) | **1** | 2 | `21.1s` | **TP (exact `TypeError` + verified test)** |
| `pathe-bug-2` | `unjs/pathe` | BUGGY | PASS | 0 | 1 (`syntactic_ast`) | 0 | 0 | `13.6s` | TP (gap) |
| `pathe-bug-3` | `unjs/pathe` | BUGGY *(mixed-PR)* | PASS | 1* | 1 (`differential_behavior_drift`) | **1** | 2 | `25.5s` | **TP (Function-Scoped Base-Revert + verified test)** (*unrelated fuzzer crash excluded from strict bugs*) |
| `pathe-clean-1` | `unjs/pathe` | REFACTOR | PASS | 0 | 0 | 0 | 0 | `10.3s` | TN |
| `pathe-feat-1` | `unjs/pathe` | TESTED_FEATURE | PASS | 0 | 0 | 0 | 0 | `9.9s` | TN |
| `pathe-feat-2` | `unjs/pathe` | TESTED_FEATURE | PASS | 0 | 0 | 0 | 0 | `22.1s` | TN |
| `val-bug-1` | `validator.js` | BUGGY | PASS | 0 | 0 | 0 | 0 | `29.3s` | **FN** (Babel-ESM `.js` missed) |
| `val-bug-2` | `validator.js` | BUGGY | PASS | 0 | 1 (`syntactic_ast`) | 0 | 1 | `34.3s` | TP (inline gap) |
| `val-bug-3` | `validator.js` | BUGGY | PASS | 0 | 1 (`syntactic_ast`) | 0 | 1 | `25.1s` | TP (inline gap) |
| `val-clean-1` | `validator.js` | REFACTOR | PASS | 0 | 0 | 0 | 0 | `16.2s` | TN |
| `val-clean-2` | `validator.js` | REFACTOR | PASS | 0 | 0 | 0 | 0 | `16.4s` | TN |
| `val-feat-1` | `validator.js` | TESTED_FEATURE | PASS | 0 | 0 | 0 | 0 | `16.2s` | TN |

### 2.2 Phase B — Strictly Frozen v5.0 Live LLM Subset (`--local-agy`, `N = 4`)

| Case ID | Repo | Proven Bugs | Verified 1-Click Fixes | Verified 1-Click Tests | Inline Comments | Suppressed Unverified | LLM Calls | Tokens | Est. USD COGS | Local CLI Wall Time |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `sv-bug-1` | `python-semver` | **1** (`IndexError`) | **1** | **1** | 2 | 0 | 2 | 2,916 | `$0.0007` | `99.9s` |
| `vol-bug-2` | `voluptuous` | 0 | 0 | **3** | 3 | 0 | 3 | 5,984 | `$0.0016` | `167.7s` |
| `pathe-bug-2` | `unjs/pathe` | **1** (`AssertionError`) | **1** | 0 | 1 | 2 *(0 leaked!)* | 5 | 6,961 | `$0.0020` | `227.9s` |
| `val-bug-1` | `validator.js` | 0 | 0 | 0 | 0 | 0 | 1 | 936 | `$0.0002` | `54.6s` |
| **Mean / Total** | **4 Untouched Repos** | **2 proven** | **2 verified fixes** | **4 verified tests** | **6** | **2 suppressed (0 leaked)** | **2.75 avg** | **4,199 avg** | **`$0.0011/PR`** | `137.5s` *(local CLI)* |

- **Key Result:** On `sv-bug-1` (`python-semver`), live LLM proved the exact `IndexError`, mechanically verified a 1-click fix, AND verified a 1-click `pytest` test for **`$0.0007`**. On `pathe-bug-2` (`unjs/pathe`), live LLM proved the semantic `driveLetter < "z"` off-by-one bug and verified a 1-click fix for **`$0.0020`** while strictly suppressing 2 unverified tests (`0` unverified leakage). On `vol-bug-2` (`voluptuous`), it generated and mechanically verified **`3 / 3`** 1-click `pytest` tests (`0` suppressed) for **`$0.0016`**.

---

## 3. Explicit Ablation: Conclave v4.0 → v5.0 on Held-Out v2 (`N = 24`, Seen-in-v2)

> **Explicit Methodology Label:** Held-Out v2 (`dateutil`, `tomli`, `qs`, `ufo`) was used to diagnose the v4.0 `dateutil/easter.py` `%` FP and `unjs/ufo` extensionless TS import skip. Therefore, this table is strictly a **before/after ablation on a seen dataset**, NOT a held-out measurement (Section 2 above is the strictly frozen held-out validation).

| Metric (Zero-LLM, `N = 24`) | Frozen v4.0 (Original Held-Out v2) | Frozen v5.0 (Ablation on v2) | Delta |
| :--- | :---: | :---: | :---: |
| **Strict Bug Detection (TP / FP / Precision / F1)** | `3` TP / `2` FP (`60.0%` P, `F1 = 0.400`) | **`4` TP / `0` FP (`100.0%` P, `F1 = 0.500`)** | **-2 FPs (`0%` FP), +0.100 F1** |
| **Inline Alerting (TP / FP / Precision / Recall / F1)** | `4` TP / `2` FP (`66.7%` P, `33.3%` R, `F1 = 0.444`) | **`6` TP / `1` FP (`85.7%` P, `50.0%` R, `F1 = 0.632`)** | **+2 TPs, -1 FP, +0.188 F1** |
| **Any Proven Signal (TP / FP / Precision / Recall / F1)** | `7` TP / `4` FP (`63.6%` P, `58.3%` R, `F1 = 0.609`) | **`9` TP / `2` FP (`81.8%` P, `75.0%` R, `F1 = 0.783`)** | **+2 TPs, -2 FPs, +0.174 F1** |
| **`dateutil/easter.py` `%` Fuzzer FPs** | `2 / 12` FPs (`du-clean-1`, `du-feat-1`) | **`0 / 12` FPs** | **100% eliminated** |
| **`unjs/ufo` (Extensionless TS + Non-`type` Imports)** | `0 / 3` caught, `0 / 3` FP | **`2 / 3` caught** (`ufo-bug-1` crash + `ufo-bug-3` regex anchor bypass w/ verified test), **`0 / 3` FP** | **+66.7% recall, 0 FP** |

*(Honest audit note on `qs-bug-2` in v2 ablation: `syntactic_ast` caught the real `&& false` mutation gap, while `active_fuzzer` also emitted `TypeError: Cannot set properties of null (setting '')` on untyped JS `assign(null, '')`; excluding that crash gives `3` audited strict bug TPs and `0` FPs — still `100%` precision.)*

---

## 4. Honest Remaining Boundaries (What Is Still NOT Solved Locally)

To stay brutally honest about where Conclave v5.0 sits today:

1. **Stateful / Full-Stack / UI / Infra E2E Bugs:** Conclave is a **unit-level** in-CI verifier. Multi-service auth flows, database migrations, distributed race conditions, CSS/UI regressions, and Terraform/K8s configs remain outside unit-level scope and belong to E2E app sandboxes (e.g., Greptile TREX / CodeRabbit Verify) or integration test suites.
2. **Go & Rust Live External Repos:** `extractGoRustDiffScopedMutants` and Go/Rust test verifiers are implemented and unit-tested (`Test 21` in `check-diff.test.ts`), but live external Go/Rust repo benchmarks were not run on this machine because `go` and `cargo` binaries are not installed locally.
3. **Babel-Only ESM in `.js` Files Without `"type": "module"`:** Exposed by `val-bug-1` (`validatorjs/validator.js`) — projects that rely on `@babel/register` to transform ESM inside typeless `.js` files still fall back to AST/behavioral mutation rather than direct Node fuzzer execution.
4. **Direct Paid HTTP API Latency:** All live-LLM runs used local `--local-agy` CLI subprocesses (`54s–228s` wall time due to per-call CLI startup). Actual direct OpenAI/Gemini/Anthropic HTTP API wall-clock latency (`~15–25s` expected) has not yet been measured locally because no paid API key is configured in this environment.
5. **External Social Proof (Human Maintainers & Real Teams):** Benchmarked precision/recall and `3` verified upstream patches exist in-repo, but real-world maintainer acceptance rates on filed GitHub issues/PRs and retention with external engineering teams remain the essential next step outside the codebase.
