# Conclave — Strictly Frozen Held-Out Precision, Recall, F1 & COGS Evaluation

**Date:** 2026-12-09  
**Frozen Artifact:** `packages/check-diff/dist/conclave-diff.cjs` (`0` runtime deps)  
**Frozen Bundle SHA-256:** `C56DE9CED59097839F434251BDB5D4D07B2BDBD198EACFBC644FBE2712BE60CA`  
**Script:** [bench/run-held-out-eval.ts](./run-held-out-eval.ts) (`npm run bench:held-out-eval`)  
**Raw JSON:** [bench/held-out-eval-results.json](./held-out-eval-results.json)

---

## 1. Scientific Protocol (Zero Post-Hoc Tuning)

To measure honest first-contact Precision, Recall, F1, False-Positive Rate, and per-PR COGS without overfitting:

1. **Strict Engine Freeze:** `packages/check-diff/src/` was built, bundled, verified (`14/14` Vitest, `0` lint violations), and **frozen** before touching any held-out repo. Zero edits were made to the engine during or after this evaluation.
2. **4 Brand-New, Never-Before-Touched Popular OSS Repos** (zero overlap with prior field/torture repos `requests`, `jmespath`, `itsdangerous`, `click`, `hono`, `zustand`, `nanoid`, `urllib3`, `httpx`, `rich`):
   - `pypa/packaging` (`1eb66ee`, Python `pytest`, `src/` layout)
   - `pallets/jinja` (`5ef7011`, Python `pytest --noconftest`, `src/` layout)
   - `vercel/ms` (`4ff48ce`, TypeScript, `Jest 30`)
   - `nodeca/js-yaml` (`3edb91f`, TypeScript ESM, `node --test`)
3. **24 Balanced Held-Out PR Diffs (`12 BUGGY + 12 CLEAN`, 6 per repo):**
   - Every buggy PR diff was pre-validated against the repo's real upstream test suite (`24/24` passed `exit 0`) so each buggy case represents a genuine **"green-CI silent regression"** — mixing crash/guard-drop bugs, security/regex/sanitization bypasses, boundary off-by-ones, and hard non-crashing spec regressions.
   - Every clean PR diff performs a behavior-preserving refactor on the same modules (`ground truth = CLEAN`).
4. **Signature-Audited Ground Truth:** Every `PROVEN_PRODUCTION_BUG` firing was manually audited against its `errorSignature`. Unrelated fuzzer crashes on buggy PRs are **NOT** credited as True Positives — they are counted honestly as False Positives!

---

## 2. Phase A — Strictly Frozen Zero-LLM Evaluation (`N = 24`)

- **Cold Baseline Reliability:** **`24/24` (`100%`)** executed cleanly across `pytest`, `Jest 30`, and `node --test`.
- **Cold Wall-Clock Time (Zero-LLM):** Median **`11.4s`**, P95 **`21.9s`** (`3.9s–22.1s`).

### Summary Confusion Matrices (Zero-LLM, Untuned)

| Evaluation Signal | Scoring Method | TP | FP | FN | TN | Precision | Recall | F1 | Clean-PR FP Rate |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Strict Bug Catching (`PROVEN_PRODUCTION_BUG`)** | **Signature-Audited (Honest)** | **2** | **3*** | **10** | **11** | **40.0%** | **16.7%** | **0.235** | **8.3%** (`1/12`) |
| **Strict Bug Catching (`PROVEN_PRODUCTION_BUG`)** | *Raw label-only (inflated by FP)* | *4* | *1* | *8* | *11* | *80.0%* | *33.3%* | *0.471* | *8.3% (`1/12`)* |
| **Mutation Hardening (`provenUncaughtFaults`)** | **Strict (Zero-LLM diff mutants)** | **3** | **0** | **9** | **12** | **100.0%** | **25.0%** | **0.400** | **0.0%** (`0/12`) |
| **Combined Genuine Signal (Audited Bug OR Gap)** | **Signature-Audited (Honest)** | **4** | **3*** | **8** | **11** | **57.1%** | **33.3%** | **0.421** | **8.3%** (`1/12`) |

> **\*Critical Audit Finding (1 Unique First-Contact Fuzzer FP):** Across all 4 brand-new repos, **`3/4` repos (`pypa/packaging`, `vercel/ms`, `nodeca/js-yaml`) had `0` false positives** (`0/18` runs). On `pallets/jinja`, the frozen Python active fuzzer passed `SimpleNamespace()` into `htmlsafe_json_dumps(obj)` and caught `TypeError: Object of type SimpleNamespace is not JSON serializable` — which is expected `json.dumps` behavior, not a bug. Because that same FP fired on `jinja-clean-2` (`CLEAN`) AND on `jinja-bug-2` / `jinja-bug-3` (`BUGGY`, unrelated to the planted bugs), auditing error signatures drops zero-LLM bug TP from `4` to `2` (`16.7%` recall) and exposes a **`25%` per-repo (`1/4`) / `8.3%` per-clean-PR (`1/12`)** first-contact active-fuzzer FP rate. By contrast, **mutation hardening (`provenUncaughtFaults`) had `0/12` (`0.0%`) false positives across all 4 untouched repos.**

### Full Per-Case Results Table (Phase A — Zero-LLM)

| Case ID | Repo | Label | Archetype | Base | Faults Killed | Proven Bugs (Audited) | Mutation Gaps | Wall Time | Honest Verdict |
| :--- | :--- | :---: | :--- | :---: | :---: | :--- | :---: | :---: | :--- |
| `pkg-bug-1` | `packaging` | BUGGY | `crash_unguarded_index` | PASS | `1/3` (33%) | **1 TP** (`differential_jittest`: `IndexError`) | **1 TP** | `11.4s` | **CAUGHT (Bug + Gap)** |
| `pkg-bug-2` | `packaging` | BUGGY | `security_regex_anchor_bypass` | PASS | `0/0` (100%) | 0 | 0 | `6.7s` | **MISS** *(anchor already deleted in PR)* |
| `pkg-bug-3` | `packaging` | BUGGY | `hard_semantic_spec_relaxation` | PASS | `1/1` (100%) | 0 | 0 | `11.7s` | **MISS** *(non-crashing `.lower()`)* |
| `pkg-clean-1` | `packaging` | CLEAN | `clean_refactor` | PASS | `0/0` (100%) | 0 | 0 | `9.2s` | **TN (Silent)** |
| `pkg-clean-2` | `packaging` | CLEAN | `clean_refactor` | PASS | `0/0` (100%) | 0 | 0 | `7.5s` | **TN (Silent)** |
| `pkg-clean-3` | `packaging` | CLEAN | `clean_refactor` | PASS | `0/0` (100%) | 0 | 0 | `8.1s` | **TN (Silent)** |
| `jinja-bug-1` | `jinja` | BUGGY | `crash_unguarded_index` | PASS | `2/2` (100%) | **1 TP** (`active_fuzzer`: `IndexError`) | 0 | `13.8s` | **CAUGHT (Bug)** |
| `jinja-bug-2` | `jinja` | BUGGY | `security_sanitization_drop` | PASS | `16/16` (100%) | **1 FP** *(unrelated `SimpleNamespace`)* | 0 | `16.9s` | **MISS + FP** *(deletion-only diff)* |
| `jinja-bug-3` | `jinja` | BUGGY | `crash_missing_existence_guard` | PASS | `16/16` (100%) | **1 FP** *(unrelated `SimpleNamespace`)* | 0 | `17.1s` | **MISS + FP** *(deletion-only diff)* |
| `jinja-clean-1` | `jinja` | CLEAN | `clean_refactor` | PASS | `1/1` (100%) | 0 | 0 | `13.0s` | **TN (Silent)** |
| `jinja-clean-2` | `jinja` | CLEAN | `clean_refactor` | PASS | `0/0` (100%) | **1 FP** *(`SimpleNamespace` not JSON)* | 0 | `9.4s` | **FP** *(first-contact fuzzer FP)* |
| `jinja-clean-3` | `jinja` | CLEAN | `clean_refactor` | PASS | `0/0` (100%) | 0 | 0 | `7.9s` | **TN (Silent)** |
| `ms-bug-1` | `ms` | BUGGY | `crash_optional_prop_deref` | PASS | `1/1` (100%) | 0 | 0 | `20.6s` | **MISS** *(custom interface `Options` skipped)* |
| `ms-bug-2` | `ms` | BUGGY | `boundary_off_by_one` | PASS | `1/1` (100%) | 0 | 0 | `17.4s` | **MISS** *(non-crashing `1.5x` boundary)* |
| `ms-bug-3` | `ms` | BUGGY | `hard_semantic_boundary_limit` | PASS | `5/5` (100%) | 0 | 0 | `21.9s` | **MISS** *(non-crashing `100`-char limit)* |
| `ms-clean-1` | `ms` | CLEAN | `clean_refactor` | PASS | `2/2` (100%) | 0 | 0 | `22.1s` | **TN (Silent)** |
| `ms-clean-2` | `ms` | CLEAN | `clean_refactor` | PASS | `0/0` (100%) | 0 | 0 | `18.5s` | **TN (Silent)** |
| `ms-clean-3` | `ms` | CLEAN | `clean_refactor` | PASS | `0/0` (100%) | 0 | 0 | `17.1s` | **TN (Silent)** |
| `yaml-bug-1` | `js-yaml` | BUGGY | `crash_unguarded_index` | PASS | `2/3` (67%) | 0 | **1 TP** | `6.2s` | **CAUGHT (Gap)** *(bug proved in Phase B!)* |
| `yaml-bug-2` | `js-yaml` | BUGGY | `clamp_bypass_range_error` | PASS | `1/1` (100%) | 0 | 0 | `3.9s` | **MISS** *(private unexported `padStart`)* |
| `yaml-bug-3` | `js-yaml` | BUGGY | `hard_semantic_surrogate_boundary` | PASS | `1/3` (33%) | 0 | **1 TP** | `5.2s` | **CAUGHT (Gap)** *(bug proved in Phase B!)* |
| `yaml-clean-1` | `js-yaml` | CLEAN | `clean_refactor` | PASS | `5/5` (100%) | 0 | 0 | `5.8s` | **TN (Silent)** |
| `yaml-clean-2` | `js-yaml` | CLEAN | `clean_refactor` | PASS | `1/1` (100%) | 0 | 0 | `4.5s` | **TN (Silent)** |
| `yaml-clean-3` | `js-yaml` | CLEAN | `clean_refactor` | PASS | `1/1` (100%) | 0 | 0 | `4.3s` | **TN (Silent)** |

---

## 3. Phase B — Frozen Live LLM (`--local-agy`) Subset: Catching Lift, Verified Fixes/Tests & Real COGS (`N = 4`)

Running the **exact same frozen bundle** with live LLM (`--local-agy`, `gemini-4-hydrogen-low`) on 4 held-out cases (`pkg-bug-1`, `yaml-bug-1`, `yaml-bug-3`, `pkg-clean-1`):

| Case ID | Repo | Label | Proven Bugs (Audited) | Verified 1-Click Fixes | Verified 1-Click Tests | Inline Comments | Unverified Suppressed | LLM Calls | Tokens (`est`) | Est. USD COGS | Wall Time (`agy` CLI) |
| :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `pkg-bug-1` | `packaging` | BUGGY | **1 TP** (`differential_jittest`: `IndexError`) | **1** | **1** | 2 | 0 | 2 | `3,023` | `$0.0006` | `90.8s` |
| `yaml-bug-1` | `js-yaml` | BUGGY | **1 TP** (`llm_bug_hunter`: `TypeError: toLowerCase`) | **1** | 0 | 1 | **1** | 3 | `4,092` | `$0.0009` | `124.1s` |
| `yaml-bug-3` | `js-yaml` | BUGGY | **1 TP** (`llm_bug_hunter`: `AssertionError` UTF-16 `0xD800`) | 0 | 0 | 1 | **1** | 3 | `5,360` | `$0.0012` | `133.3s` |
| `pkg-clean-1` | `packaging` | CLEAN | **0 (TN)** | 0 | 0 | **0** | 0 | 2 | `5,325` | `$0.0012` | `90.8s` |

### Key Takeaways from Phase B
1. **Live LLM Catching Lift on Hard Semantic Bugs:** Both `yaml-bug-1` (`TypeError`) AND `yaml-bug-3` (the **hard non-crashing UTF-16 high-surrogate boundary `ch >= 0xD800 -> ch > 0xD800`**!) had `0` proven bugs in zero-LLM Phase A, and **both were mechanically reproduced on unmodified PR code** in Phase B (`3/3` buggy cases proved, `2/3` with mechanically verified 1-click fixes, `0/1` false positives on `pkg-clean-1`).
2. **Strict Zero-Unverified Inline Policy Worked Exactly as Designed:** On `yaml-bug-1` and `yaml-bug-3`, generated regression tests failed mutant verification (`DID_NOT_KILL_MUTANT` / `FAILED_ON_ORIGINAL`), and Conclave **strictly suppressed both (`suppressedUnverifiedCount = 1` each)** — posting **zero unverified suggestions** inline while surfacing the mechanically verified bug & 1-click fix!
3. **Real Unit Economics (COGS):** Mean **`2.5` LLM calls/PR**, **`4,450` tokens/PR**, **`$0.00095/PR`** at flash/mini list pricing (`$0.0006–$0.0012/PR`, and ~`$0.015–$0.025/PR` even on frontier Sonnet-class pricing).
4. **Honest Latency Caveat:** Wall-clock time in Phase B (`90.8s–133.3s`) is dominated by local `agy.exe` CLI subprocess spawn overhead (~`35–45s` per invocation). Direct HTTP API latency (`--llm-url`) was not measured in this environment because no paid API key env var is configured; eliminating `agy.exe` spawn overhead with direct API calls (2–4s/call) is expected to run the same 2–3 calls in ~`15–25s` total.

---

## 4. Honest Engineering Gaps Exposed by the Frozen Run (Next Backlog, NOT Post-Hoc Tuned)

1. **Python Active Fuzzer JSON-Serialization FP (`SimpleNamespace`):** `json.dumps` intentionally raises `TypeError` on arbitrary non-JSON Python objects; `jittest-fuzzer.ts` should recognize `is not JSON serializable` as an expected serialization contract error (not a crash bug).
2. **Deletion-Only Diff Blind Spot (`jinja-bug-2`, `jinja-bug-3`):** `git diff -U0` only records added/modified line numbers; pure line deletions (removing a security escape or guard) leave 0 lines in `changedLinesByFile`, so diff-scoped mutation and bug probing skipped the enclosing function.
3. **Zero-LLM Recall Ceiling vs. LLM Catching:** Zero-LLM alone achieved **`16.7%` audited bug recall** and **`25.0%` mutation-gap recall** (`33.3%` combined) on green-CI regressions; adding a fast, cheap (`< $0.001/PR`) LLM Catching-JiTTest + batched triage pass is what unlocks hard semantic bugs like `yaml-bug-3` while keeping `0` unverified inline comments.
