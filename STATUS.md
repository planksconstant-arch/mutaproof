# Conclave — Project Status

**Updated:** 2026-12-09  
**License:** Apache-2.0  
**Category:** **Unit-Level Execution-Verified PR Hardening & Catching** — `@conclave/check-diff` (`0` runtime deps; complementary to hosted E2E sandboxes like Greptile TREX and CodeRabbit Verify) + optional companion `@conclave/mcp-pin`.

---

## Verified Engineering Status

| Check | Status | Details |
| :--- | :---: | :--- |
| TypeScript Build (`pnpm run build`) | **PASS** | `0` errors across `packages/check-diff` (11 focused modules) and `bench` |
| Standalone Bundle & npm Tarballs | **PASS** | `packages/check-diff/dist/conclave-diff.cjs` (`0` runtime deps, `1.1 MB` tarball) & `@conclave/mcp-pin` (`4.7 kB` tarball) verified via `npm pack --dry-run` |
| Security & Hygiene Linter (`pnpm run lint`) | **PASS** | `0` violations across `32` source files |
| Full Vitest Suite (`pnpm test`) | **PASS** | `2/2` test files, **`28/28` tests** (v6.2 transpiled-stack `isExplicitThrowOrigin` anti-FP, stateful HTTP auth-bypass/5xx Fetch probe, diff-scoped SQL/GHA/Terraform/K8s contract gate, Babel-ESM `.js` + `export default function` fuzzing, `Record<string, string>` clean seeding, Go/Rust differential fuzzers & function-scoped base-revert splicer, plus all 23 v5.0 tests) |
| Live External Go & Rust OSS Benchmark (`npm run bench:go-rust-live`, WSL2 Linux) | **PASS** | Frozen v6.2 (`SHA-256: F62701DC...`, `N=8`, zero-LLM, zero post-hoc tuning) on **`google/uuid`** (Go `1.27.5`) + **`dtolnay/semver`** (Rust `1.100.1`): **`8/8` baselines PASS**, **Inline Alerting `4/4` recall, `0/4` FP (`F1 = 1.000`, `2.3s–15.4s`)** — caught both Go & Rust panics + verified 1-click Go/Rust regression tests via Base-Revert |
| Strictly Frozen v6.0 Held-Out v4, v6.2 Ablation, Direct HTTP & Antigravity Claude Benchmarks | **PASS** | Held-Out v4 (`N=16`): **Stateful HTTP `3/3` bugs, `0/3` bug FPs**; **SQL/GHA/Terraform/K8s `3/3` bugs, `0/3` FPs (`F1 = 1.000`)**; v6.2 `isExplicitThrowOrigin` ablation eliminated both `validator.js` `assertString` FPs (**Strict Bug `7/8` TP, `0/8` FP = `100%` precision, `F1 = 0.9333`**); Direct HTTP Ollama (`qwen2.5-coder:7b`) ran **`2.02×` faster** (`68.1s` mean, `16–19s` LLM, verified 1-click fix & test); Antigravity `claude-sonnet-5-5-low` proved `sv-bug-1` + verified fix & pytest test (`$0.0151`) |
| Strictly Frozen v5.0 Held-Out v3 (`npm run bench:held-out-v3`) | **PASS** | `24/24` baselines PASS across 4 brand-new untouched repos (`python-semver`, `voluptuous`, `unjs/pathe`, `validatorjs/validator.js`; `12` silent bugs incl. `3` mixed-PR files + `6` clean refactors + `6` tested features; frozen `SHA-256: 4FA823E4...`, ZERO post-hoc tuning): **`6/6` live `--noconftest` auto-recoveries**, **`0/12` (`0.0%`) FP rate** across all metrics, **`91.7%` (`11/12`, `F1 = 0.9565`)** zero-LLM Any Proven Signal recall, **`50.0%` (`6/12`, `F1 = 0.6667`)** Inline Alerting recall, **`3/3` mixed-PR files caught**; live-LLM (`N=4`) proved `sv-bug-1` + `pathe-bug-2` with `2` verified 1-click fixes & `4` verified 1-click tests (`0` unverified leakage), **`$0.0011/PR` mean COGS** |
| v4.0 → v5.0 Ablation on v2 (`bench/v5-ablation-on-v2-results.json`) | **PASS** | Explicitly labeled seen-in-v2 ablation (`N=24`): `dateutil/easter.py` `%` FPs `2/12 → 0/12` (`100%` Strict Bug precision), `unjs/ufo` `0/3 → 2/3` caught (`0/3` FP), zero-LLM Inline Alerting `F1 0.444 → 0.632`, Any Proven Signal `F1 0.609 → 0.783` |
| Strictly Frozen v4.0 Held-Out v2 (`npm run bench:held-out-v2`) | **PASS** | Prior frozen v4.0 baseline (`SHA-256: B85305C5...`, `N=24`): `24/24` baselines (`2.8s` median), `0/12` Base-Revert FP, `58.3%` audited recall, `$0.00135/PR` mean COGS |
| Real Head-to-Head vs. StrykerJS 10.1.1 (`npm run bench:stryker-h2h`) | **PASS** | On `4` `vercel/ms` PR diffs (`Jest 30`): frozen Conclave v4.0 (zero-LLM) scored **`3/3` recall, `0/1` FP (`F1 = 1.000`, `130.4s` total)** vs. **`StrykerJS 10.1.1`** at **`2/3` recall, `1/1` FP (`F1 = 0.667`, `720.3s` total)** — Conclave caught the `ms-bug-1` `TypeError` crash Stryker missed, stayed silent on `ms-clean-1` where Stryker false-positived, and ran `5.5×` faster |
| v3.1 → v4.0 Ablation on v1 (`npm run bench:held-out-eval`) | **PASS** | On v1 `N=24` (`packaging`, `jinja`, `ms`, `js-yaml`, explicitly labeled ablation): zero-LLM bug catching `F1 0.235 → 0.588` (`0` FPs), actionable inline alerting `F1 0.235 → 0.800` (`66.7%` recall, `100%` precision), combined proven signal **`75.0%` recall / `0.0%` FP (`F1 = 0.857`)** |
| Wild 5-Repo Bundle Torture Suite (`pnpm run bench:wild-torture`) | **PASS** | `5/5` PASS with **`0` false-positive bugs** across `psf/requests`, `jmespath/jmespath.py`, `pallets/itsdangerous`, Async DI TS Middleware (+ E2E decoy), and Git PR Differential Regression |
| Popular 6-Repo OSS Field Test (`pnpm run bench:popular-oss`) | **PASS** | `6/6` baseline PASS with **`0` false-positive bugs** across `honojs/hono` (`warm-vitest`, Vitest 5), `pmndrs/zustand` (`warm-vitest`, Vitest 5.1), `ai/nanoid` (`node --test`), `urllib3/urllib3` (`warm-pytest`), `encode/httpx` (`warm-pytest`), and `Textualize/rich` (`warm-pytest`) |
| Live Active Open-PR Hunt & Zero-Homework Proof (`pnpm run bench:open-pr-hunt`) | **PASS** | `3.75×` speedup on `hono` (`162.8s -> 43.4s`) + **`27.6s`** with LLM on `urllib3#5388`; **`5` verified 1-click tests** (`hono`, `requests#7068`, `requests#7520`) + **`1` proven `OverflowError` & verified 1-click fix** on active open PR `Textualize/rich#4157` (`0` false positives across 11 clean-baseline open PRs) |
| Live OSS Catch + Verified 1-Click Fix Proof (`pnpm run bench:jittest-live`) | **PASS** | Automatically caught unfixed bugs & mechanically verified 1-click GitHub ```` ```suggestion ```` fixes on unmodified `psf/requests` (`HEAD 3c7baaa`) and `jmespath/jmespath.py` (`HEAD 2812594`) |
| Upstream Real-Bug Patch Verifier (`pnpm run verify:real-bugs`) | **PASS** | `3/3` real unfixed bugs reproduced on `HEAD`, fixed by patch, passing full upstream `pytest` (`230`, `993`, `992` passed) — ready to file via `contrib/real-world-bugs/FILE_UPSTREAM_ISSUES.md` |

---

## Shipped Core Pillars (Conclave v3)

1. **Catch (`jittest-fuzzer.ts` + `bug-triage.ts`):**
   - Zero-LLM type-aware edge-case crash fuzzer supporting sync & `async` functions, exported class methods with auto-stubbed DI constructors (`MagicMock` / JS `Proxy`), structured HTTP/options objects, and strict type-annotation + public-API contract discipline (`0` false positives on explicit `raise`/`throw` guards or custom domain types).
   - Meta-style **Differential "Dodgy Diff" JiTTests** (`PASS` on `git base`, `CRASH` on PR → `differential_regression_bug`).
   - Deterministic high-precision bug probes + bounded 2-turn self-repairing LLM Catching-JiTTest loop.
2. **Cross-File Call-Graph Context (`repo-context.ts`) & Verified 1-Click Fixes (`fix-verifier.ts`):**
   - Fast zero-dep cross-file context slicer resolving local imported definitions/types + up to 6 cross-file call sites in TypeScript/JS and Python.
   - Mechanically proves every proposed fix: *(1) repro FAILS on PR → (2) repro PASSES after fix → (3) full repo test suite PASSES 100%* → attaches `VERIFIED_FIX` + native GitHub ```` ```suggestion ```` block.
3. **Strict Zero-Unverified Inline Policy + Always-On ROI & COGS Ledger (`github-review.ts`, `ach-engine.ts`):**
   - Strict `--max-comments 3` priority ranker (`VERIFIED_FIX` bugs > Proven Bugs > Verified 1-Click Tests); **suppresses** any generated test that failed verification (`DID_NOT_KILL_MUTANT` / `FAILED_ON_ORIGINAL`) after bounded 1-turn self-repair; stays silent in PR threads on clean PRs while emitting an always-on ROI + real token/USD COGS + stage wall-time `checkRunSummary` to `$GITHUB_STEP_SUMMARY` via fork-safe `pull_request` workflow (`.github/workflows/conclave-diff.yml`).
4. **Warm Multi-Language Runners & Import-Graph Unit-Test Slicing (`warm-runners.ts`, `ach-engine.ts`):**
   - Warm Python `pytest` (`1.86×`–`2.81×` faster, 100% kill parity), warm TypeScript `Vitest` `vmThreads` (`2.88×`–`5.24×` faster, 100% kill parity), warm in-process `Jest` `runCLI`, import-graph unit-test slicing (skips slow `e2e`/`integration` decoys), Go (`-count=1 -failfast`), and Rust (`--lib`) + `--apply-tests` with automatic regression rollback.
5. **Strict CI-Only `in-toto` v1 Attestations (`attestation.ts`) & Zero-Dep `@conclave/mcp-pin`:**
   - Refuses local same-host signing; requires isolated CI runner + `CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`.
