# Conclave

**Your AI agent's tests are green — prove they actually kill bugs.**

Open-source (`Apache-2.0`), zero-dependency **In-CI Execution-Verified PR Hardening, Differential Catching & Full-Stack E2E Sandbox** CLI (`@conclave/check-diff`): warm diff-scoped behavioral + AST mutation testing (`pytest`, `Vitest vmThreads`, `Jest`), polyglot Go/Rust/Python/TS/JS differential fuzzing (`PASS` on `git base`, `CRASH` on PR), zero-dep **Headless Chrome/Edge CDP** browser E2E & live **`node:sqlite`** migration differential sandboxes (`--app-cmd`, `--app-routes`), auto-verified 1-click regression tests, and 3-phase mechanically verified 1-click fixes — running **inside your existing CI runner** with zero hosted sandbox lock-in.

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-emerald.svg)](./LICENSE)

---

## Where Conclave Fits (Honest Competitive Positioning)

AI coding agents (Claude Code, Cursor, Codex, Devin) ship more PRs with shallow green tests. Commercial AI review has already moved beyond static diff reading — **Greptile TREX** (GA Oct 2026) and **CodeRabbit Verify** (public beta) spin up your full app in a hosted sandbox and run LLM-driven end-to-end flows. Conclave is **not** a hosted E2E app sandbox; it solves the complementary **deterministic unit-level verification** layer inside your own CI:

| Tool Category | How It Works | Strengths & Gaps | Conclave's Complementary Niche |
| :--- | :--- | :--- | :--- |
| **Static Text AI Reviewers** (`Cursor Bugbot`, `GitHub Copilot Review`) | Reads text diffs with an LLM and posts review comments | Fast setup, broad style/logic feedback — does not execute code or prove findings | **Strict Zero-Unverified Inline Policy:** Every inline bug comment requires an executable failing stack trace on unmodified PR code, and every inline 1-click test/fix must pass mechanical verification (unverified suggestions are suppressed). |
| **Hosted E2E Runtime Reviewers** (`Greptile TREX`, `CodeRabbit Verify`) | Boots the full application in a hosted vendor sandbox and runs LLM-driven E2E flows | Great for full-stack UI/API integration flows — requires hosted vendor execution, app boot config, and credit pricing | **Deterministic Unit-Level In-CI Verification (`0` runtime deps):** Runs inside your own GitHub Actions runner in seconds using your existing unit test suite (`pytest`, `Vitest`, `Jest`, `node --test`) — catches silent unit-level edge-case gaps, differential regressions, and missing assertions without booting a full app or uploading code to a hosted sandbox. |
| **Full-Repo Syntactic Mutators** (`StrykerJS`, `mutmut`, `cargo-mutants`) | Full-suite syntactic operator mutations across a language ecosystem | Battle-tested language mutators — typically full-repo, slower cold starts, and leave writing missing tests as homework | **Diff-Scoped Behavioral + AST + Zero-Homework Auto-Verified Tests:** Scoped strictly to PR diff lines, warm single-process `pytest`/`Vitest`/`Jest`, 1-turn self-repairing verified test synthesis (`--apply-tests` with rollback), and an always-on `$GITHUB_STEP_SUMMARY` ROI & COGS ledger while keeping clean PR threads silent. |

---

## Core Package (`@conclave/check-diff`)

**[`@conclave/check-diff`](./packages/check-diff/README.md)** (`packages/check-diff/dist/conclave-diff.cjs`, **`0` runtime npm deps**, `~1.1 MB` tarball):

- **Pillar 1 — Harden (Warm Diff-Scoped Mutation + Zero-Homework Verified Tests):** 10 offline behavioral fault classes + diff-scoped AST + optional single-shot batched `survivorTriageProposer`, accelerated by warm single-process **Python `pytest`**, **TypeScript `Vitest` `vmThreads`**, and **in-process `Jest` `runCLI`** runners + import-graph unit-test slicing (skips slow `e2e`/`integration` suites) + bounded **1-turn test self-repair** + mechanical verification (`PASS` on PR, `FAIL` on injected bug) and `--apply-tests` with automatic rollback.
- **Pillar 2 — Catch (`PROVEN_PRODUCTION_BUG` & Differential "Dodgy Diff" JiTTests):** Zero-LLM type-aware edge-case unit fuzzer (sync & `async` functions, DI class methods with auto-stubbed constructors, strict type-contract discipline) + Meta-style **Differential "Dodgy Diff" JiTTests** (`PASS` on `git base`, `CRASH` on PR) + deterministic invariant probes + bounded 2-turn self-repairing LLM bug-hunter.
- **Pillar 3 — Verified 1-Click Fixes (`VERIFIED_FIX`) & Cross-File Context:** Zero-dep cross-file call-graph & imported-type slicer (`repo-context.ts`) feeding bug-hunting, hardening, and patch synthesis. Every proposed fix is mechanically proved across 3 phases in an isolated mirror: *(a) repro FAILS on PR → (b) repro PASSES after fix → (c) full repo test suite PASSES 100%*.
- **Pillar 4 — Strict Zero-Unverified Inline Policy + Always-On CI ROI & COGS Ledger:** Caps inline PR review comments at `--max-comments 3`, **suppresses** any test suggestion that failed verification (`DID_NOT_KILL_MUTANT` / `FAILED_ON_ORIGINAL`), stays completely silent in PR threads on clean PRs, and writes a permanent ROI + real token/USD COGS + wall-time breakdown (`checkRunSummary`) to `$GITHUB_STEP_SUMMARY` on every run. Also exposes a focused 1-tool MCP server (`--mcp` → `conclave_check_diff`).

### Optional Companion Utilities
- **CI-Only `in-toto` Statement v1 Attestations (`--attest`):** Optional Ed25519 signing strictly inside isolated CI runners (`CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`); refuses same-host local signing.
- **[`@conclave/mcp-pin`](./packages/mcp-pin/README.md)** (`packages/mcp-pin/bin/mcp-pin.mjs`, ~270 lines, `0` runtime deps): Optional standalone MCP tool-schema SHA-256 TOFU pinning proxy (`stdio` + HTTP/SSE) kept in-repo as a separate utility.

---

## Quick Start

```bash
# Build TypeScript & self-contained zero-dependency bundle
pnpm install
pnpm run build
pnpm run bundle:standalone

# 1. Zero-config PR check (Differential JiTTests + Active Fuzzer + Warm ACH + GitHub inline review JSON)
node packages/check-diff/dist/conclave-diff.cjs --diff HEAD --max-comments 3 --github-review-json

# 2. Live LLM Catching + Verified 1-Click Fixes + Auto-Verified Regression Tests (Ollama / OpenRouter / OpenAI / --local-agy)
CONCLAVE_ACH_LLM_URL=http://127.0.0.1:11434/v1 CONCLAVE_ACH_LLM_MODEL=qwen2.5-coder:7b \
  node packages/check-diff/dist/conclave-diff.cjs --diff origin/main --markdown --apply-tests

# 3. Focused 1-tool MCP server (`conclave_check_diff`) for Claude Code / Cursor / Antigravity
node packages/check-diff/dist/conclave-diff.cjs --mcp

# 4. Tiny zero-dep MCP tool-schema SHA-256 pinning proxy
node packages/mcp-pin/bin/mcp-pin.mjs --server github -- npx -y @modelcontextprotocol/server-github
```

Drop-in GitHub Actions inline PR review workflow (stays silent on clean PRs; posts max 3 proven inline comments with 1-click ```` ```suggestion ```` buttons): [.github/workflows/conclave-diff.yml](./.github/workflows/conclave-diff.yml).

---

## Real-World Proof & Empirical Benchmarks

Every result below is backed by committed scripts and raw JSON in `bench/` and `contrib/`.

### 0. Strictly Frozen v8.0 Enterprise Scale, Monorepo, Mined Real-PR & `mutmut` H2H + v7.0 Polyglot/Full-Stack Benchmarks

Full v8.0 Enterprise Report: [bench/V8_ENTERPRISE_SCALE_REPORT.md](./bench/V8_ENTERPRISE_SCALE_REPORT.md) · v7.0 Report: [bench/V7_FULLSTACK_AND_POLYGLOT_REPORT.md](./bench/V7_FULLSTACK_AND_POLYGLOT_REPORT.md) · v6.0 Report: [bench/V6_FULLSTACK_DIRECT_HTTP_REPORT.md](./bench/V6_FULLSTACK_DIRECT_HTTP_REPORT.md) · StrykerJS H2H: [bench/V4_BENCHMARK_AND_STRYKER_H2H_REPORT.md](./bench/V4_BENCHMARK_AND_STRYKER_H2H_REPORT.md)

- **Strictly Frozen v8.0 Enterprise & Large-Scale Suite (`SHA-256: 14BEBF48...`, `0` runtime deps, ZERO post-hoc tuning):**
  - **Enterprise Authenticated SPA + PostgreSQL DDL + Air-Gap Policy + OASIS SARIF 2.1.0 (`N = 10`):** **`10/10` (`F1 = 1.000`, `0/5` FP)** — Auth SPA CDP (`--app-auth-header`, Next.js `#__next_error__`, `console.error` hydration, button-click `500`: **`3/3` TP, `0/2` FP, `9.7–10.2s`**); Postgres DDL (`CREATE EXTENSION`, `ENUM`, `BIGSERIAL`, `UUID`, `JSONB`, `TIMESTAMPTZ DEFAULT NOW()`, `CREATE INDEX CONCURRENTLY`, `::jsonb`: **`2/2` TP, `0/3` FP, `1.0–2.1s`**); valid **SARIF 2.1.0**; `--air-gapped` blocked external LLM egress (`exit 2`); hardened non-root container runner at [docker/Dockerfile.conclave-ci](./docker/Dockerfile.conclave-ci) & [.github/workflows/conclave-enterprise-gate.yml](./.github/workflows/conclave-enterprise-gate.yml).
  - **10,003-File / 100-Package Enterprise Monorepo (`Multi-Depth Sparse Overlay Mirror`):** End-to-end PR check in **`4.69s–5.99s`** (vs. `4.14s` for a single naive 10k-file copy alone), catching `TypeError` bug on `pkg-042` (`1/1`) with `0/1` FP on `pkg-077`.
  - **Mined Real Historical OSS Commits (`N = 47`, ZERO synthetic mutations — `uuid`, `go-version`, `click`, `itsdangerous`):** **`p50 = 1.04s`, `p95 = 6.26s`, `mean = 3.05s`**, **`0/34` (`0.0%`) false-positive crash bugs**, **`76.5%` (`26/34`) silent** on clean commits, `34/47` (`72.3%`) cold baseline pass rate (`100%` Go, `93.3%` `click`, `0/12` `itsdangerous` due to uninstalled `freezegun`).
  - **Real Python Competitor H2H vs. `mutmut 3.10.0` (`pallets/itsdangerous`, `N = 6`):** Conclave v8.0 (zero-LLM) achieved **`0/2` (`0.0%`) FP, `100%` precision, `1.24×` faster (`6.2s` vs `7.7s`), proved live `IndexError` crash** (honestly reporting `1/4` recall on 3 single-line silent `if`s), while `mutmut 3.10.0` hit **`2/2` (`100%`) FP** (`19` noisy whole-file survivors on every clean refactor; `130` raw survivors across 6 PRs, `0` runtime crashes).
- **Strictly Frozen v7.0 (`SHA-256: 3259B718...`, `0` runtime deps, ZERO post-hoc tuning, `N = 40` new cold cases):**
  - **Live Linux Go & Rust Real Upstream OSS (`N = 16`, 4 real upstream repos, ZERO synthetic helpers — `hashicorp/go-version::NewSemver`, `google/uuid::Parse`, `#![no_std]` `dtolnay/semver::Version::parse`, `tailhook/humantime::parse_duration`):** On all `15/15` green-CI PRs, **Inline Alerting `7/7` (`100%`) recall, `0/8` (`0.0%`) FP (`F1 = 1.000`)** in `3.3s–9.5s` (`7/8` TP, `0/8` FP, `F1 = 0.9333` raw incl. 1 upstream-caught `base=FAIL`) — catching 3 native Go/Rust panics + 4 zero-LLM verified 1-click Go/Rust regression tests.
  - **Brand-New Untouched Untyped JS Cold Eval (`N = 12` — `npm/node-semver` + `expressjs/cors`):** **`12/12` baselines PASS**, **`0/6` (`0.0%`) FP cold** across all 4 multi-hop cross-file `throw new TypeError(...)` gauntlets in `node-semver` (`gt.js`, `major.js`, `cmp.js`, `outside.js`) and `cors` (`3/6` zero-LLM recall, `100%` precision, `F1 = 0.6667`).
  - **Live Headless Chrome CDP + Ephemeral `node:sqlite` Full-Stack E2E (`N = 12`, zero npm deps):** **Overall Strict Bug `5/6` TP (`83.3%`), `0/6` FP (`100%` precision, `F1 = 0.9091`)** — Live `node:sqlite` migrations **`3/3` TP, `0/3` FP (`F1 = 1.000`, `1.9–2.1s`)**; Headless Chrome CDP **`2/3` TP, `0/3` bug FP (`F1 = 0.800`, `9.3–14.6s`)** catching browser JS crashes and button-click `500` API regressions.
- **Strictly Frozen v6.0 Held-Out v4 (`N = 16`, ZERO post-hoc tuning) + v6.2 `assertString` Ablation:**
  - **Stateful HTTP / Fetch API Routes (`N = 6`):** **`3/3` (`100%`) bugs caught** (`401->200` auth bypass, malformed-JSON 5xx, missing-header 5xx in `1.2–4.4s`), **`0/3` bug FPs**.
  - **SQL / GitHub Actions / Terraform / K8s Infra (`N = 6`):** **`3/3` (`100%`) bugs caught, `0/3` FPs (`F1 = 1.000`, `0.8–2.6s`)** (unbounded `UPDATE` without `WHERE`, `pull_request_target` head-checkout RCE, `0.0.0.0/0` PostgreSQL port 5432).
  - **Babel-ESM `.js` (`validatorjs/validator.js`):** Fixed Held-Out v3's sole miss (`val-bug-1` caught + verified 1-click test); v6.2 transpiled-stack-line `isExplicitThrowOrigin` eliminated both imported-`assertString.js` FPs (`Strict Bug Detection` ablation on v4: **`7/8` TP, `0/8` FP = `100%` precision, `F1 = 0.9333`**).
  - **Live Direct HTTP Ollama (`qwen2.5-coder:7b`, `$0.00`) & Antigravity Claude Sonnet/Opus Benchmarks:** Direct HTTP ran **`2.02×` faster** than `--local-agy` (`68.1s` mean, `16–19s` LLM, exact `api_usage` tokens, verified 1-click fix on `pathe-bug-1` & test on `val-bug-1`); Antigravity `claude-sonnet-5-5-low` proved `sv-bug-1` + verified 1-click fix & pytest test (`$0.0151`) while strictly suppressing unverified suggestions on `pathe-bug-2`.
- **Strictly Frozen v5.0 Held-Out v3 (`N = 24` across 4 brand-new untouched repos: `python-semver`, `voluptuous`, `unjs/pathe`, `validatorjs/validator.js`; frozen `SHA-256: 4FA823E4...`, ZERO post-hoc tuning):**
  - **`24/24` (`100%`) baselines PASS** (including **`6/6` live `--noconftest` baseline auto-recoveries** on `python-semver`), **`0/12` (`0.0%`) False Positives** across all clean refactors AND all well-tested features across all metrics, **`91.7%` (`11/12`) zero-LLM Any Proven Signal recall (`100%` precision, `F1 = 0.9565`)**, **`50.0%` (`6/12`) zero-LLM Inline Alerting recall (`100%` precision, `F1 = 0.6667`)**, and **`3/3` mixed-PR files caught** (with the new Function-Scoped Base-Revert Oracle isolating `reverseResolveAlias()` inside `pathe/src/utils.ts` and emitting a zero-LLM verified 1-click test while keeping the sibling tested `filename()` feature intact). Honest miss: `val-bug-1` (Babel-ESM `.js` without `"type": "module"`).
  - Live-LLM subset (`--local-agy`, `N = 4`): proved `sv-bug-1` (`IndexError` + verified 1-click fix + verified `pytest` test, `$0.0007`), generated **`3/3` verified `pytest` tests** on `vol-bug-2` (`$0.0016`), proved `pathe-bug-2` (`driveLetter < "z"` off-by-one + verified 1-click fix, suppressing `2` unverified tests with `0` inline leakage, `$0.0020`), **`$0.0011/PR` mean COGS**.
- **v4.0 → v5.0 Ablation on Held-Out v2 (`N = 24`, explicitly labeled seen-in-v2 ablation):** Eliminated `dateutil/easter.py` `%` fuzzer FPs (`2/12 → 0/12`, `100%` Strict Bug precision), unlocked `unjs/ufo` extensionless TS + non-`type` imports (`0/3 → 2/3` caught, `0/3` FP), lifting zero-LLM Inline Alerting `F1 0.444 → 0.632` and Any Proven Signal `F1 0.609 → 0.783`.
- **Real Head-to-Head vs. `StrykerJS 10.1.1` (`vercel/ms`, Jest 30, `N = 4`):** Frozen Conclave v4.0 (zero-LLM) achieved **`3/3` recall, `0/1` FP (`F1 = 1.000`, `130.4s` total)** vs. `StrykerJS 10.1.1` at **`2/3` recall, `1/1` FP (`F1 = 0.667`, `720.3s` total)** — Conclave caught the `ms-bug-1` `TypeError` crash Stryker missed, stayed silent on `ms-clean-1` where Stryker false-positived, and ran `5.5×` faster.

### 1. Live End-to-End Proof on Unmodified Famous OSS `HEAD` (Automated Bug Discovery + Verified 1-Click Fixes)

Script: [bench/run-jittest-live-proof.ts](./bench/run-jittest-live-proof.ts) · Report: [bench/JITTEST_LIVE_PROOF_REPORT.md](./bench/JITTEST_LIVE_PROOF_REPORT.md) · Raw JSON: [bench/jittest-live-proof-results.json](./bench/jittest-live-proof-results.json)

Running Conclave v3 live (`agy:gemini-4-hydrogen-low` for fix synthesis, zero human hints) on **unmodified upstream `HEAD`**:
- **`psf/requests` (`HEAD 3c7baaa`, ~400M+/mo downloads) — `src/requests/utils.py` (`guess_filename`):** Automatically reproduced `AssertionError: str returned None but bytes returned b'<stdin>'` AND mechanically verified a **1-line 1-click GitHub suggestion fix** (`name[:1] not in ("<", b"<") and name[-1:] not in (">", b">")`) passing both the repro and upstream `pytest` (`40.3s`, `1` inline comment).
- **`jmespath/jmespath.py` (`HEAD 2812594`, ~180M+/mo downloads; AWS CLI / `boto3`) — `jmespath/functions.py` (`_func_contains`):** Automatically reproduced `TypeError: 'in <string>' requires string as left operand` via both deterministic probe and **zero-LLM active edge-case fuzzer**, AND mechanically verified a **1-click GitHub suggestion fix** passing both the repro and upstream `pytest`.

### 2. Wild 5-Repo Standalone Bundle Torture Suite (Zero-LLM, 0 False-Positive Bugs)

Script: [bench/run-wild-torture-suite.ts](./bench/run-wild-torture-suite.ts) · Report: [bench/WILD_TORTURE_SUITE_REPORT.md](./bench/WILD_TORTURE_SUITE_REPORT.md) · `pnpm run bench:wild-torture`

Executed using the **actual bundled zero-dependency executable** (`packages/check-diff/dist/conclave-diff.cjs`) across 5 diverse repos:
- **`psf/requests` (`HEAD 3c7baaa`):** `warm-pytest`, `8` cross-file symbols resolved → **`1` proven bug (`0` false positives)** (`bytes[0] != "<"`).
- **`jmespath/jmespath.py` (`HEAD 2812594`):** `warm-pytest`, `8` cross-file symbols resolved → **`1` proven bug (`0` false positives)** (`_func_contains` `TypeError`).
- **`pallets/itsdangerous` (`HEAD 672971d`):** `5` cross-file symbols resolved → **`0` false-positive bugs** (caught `1` real untested `raise BadData` path).
- **Async DI TS Middleware (`+ E2E decoy`):** Import-graph unit-test slicer skipped the E2E decoy, auto-stubbed the DI constructor, and caught the async `TypeError` crash (`4.32s`).
- **Git PR Differential Regression (`toSlug`):** Zero-config `--diff HEAD` caught the Dodgy-Diff regression (`base=OK → PR=CRASH`, `4.95s`).

### 3. Three Verified, Currently Unfixed Production Bugs & Ready-to-File Upstream Patches

Reports, patches, 1-command `gh issue create` guide & verifier: [contrib/real-world-bugs/README.md](./contrib/real-world-bugs/README.md) · [FILE_UPSTREAM_ISSUES.md](./contrib/real-world-bugs/FILE_UPSTREAM_ISSUES.md) · `pnpm run verify:real-bugs`

| # | Famous Repo (`HEAD`) | Location | Unfixed Bug Reproduced on `HEAD` | Verified Fix + Full Upstream `pytest` |
| :---: | :--- | :--- | :--- | :--- |
| 1 | **`psf/requests`** (`3c7baaa`, 2026-10-26) | `src/requests/utils.py:286` (`guess_filename`) | Python 3 `b"<stdin>"[0]` is `int` `60` (`60 != "<"` always `True`), returning `b"<stdin>"` instead of `None`. | **Confirmed externally on `2.34.2`!** [`psf/requests#7662`](https://github.com/psf/requests/issues/7662) (*"Confirmed on 2.34.2 -- I hit the same thing... I'll put up a patch."*) · `tests/test_utils.py`: **`230 passed, 1 skipped`** ([report](./contrib/real-world-bugs/01-psf-requests-guess-filename-bytes-bug.md) / [patch](./contrib/real-world-bugs/01-psf-requests-guess-filename-bytes-bug.patch)) |
| 2 | **`jmespath/jmespath.py`** (`2812594`, 2026-01-22) | `jmespath/functions.py:215` (`_func_contains`) | `contains(a, \`123\`)` on a string crashes with unhandled `TypeError`; `contains(\`[true]\`, \`1\`)` returns `True` despite JMESPath `1 == true -> False`. | **Filed live:** [`jmespath/jmespath.py#406`](https://github.com/jmespath/jmespath.py/issues/406) · Full upstream `pytest tests`: **`993 passed, 1 skipped`** ([report](./contrib/real-world-bugs/02-jmespath-contains-crash-and-bool-confusion.md) / [patch](./contrib/real-world-bugs/02-jmespath-contains-crash-and-bool-confusion.patch)) |
| 3 | **`jmespath/jmespath.py`** (`2812594`, 2026-01-22) | `jmespath/visitor.py:155` (`visit_comparator`) | `jmespath.search('a < b', {'a': 1, 'b': '2'})` crashes with unhandled `TypeError` instead of returning `None`. | **Filed live:** [`jmespath/jmespath.py#169` comment](https://github.com/jmespath/jmespath.py/issues/169#issuecomment-7569527373) · Full upstream `pytest tests`: **`992 passed, 1 skipped`** ([report](./contrib/real-world-bugs/03-jmespath-mixed-order-comparison-crash.md) / [patch](./contrib/real-world-bugs/03-jmespath-mixed-order-comparison-crash.patch)) |

- *Honest prior-art note:* Auditing `psf/requests` `HEAD 3c7baaa` also independently surfaced `src/requests/utils.py:133` (`proxy_bypass_registry` unanchored `re.match`), which matches open upstream issue `psf/requests#7629` and is not counted above. Separately staged test-gap PRs for `pallets/itsdangerous` and `pallets/markupsafe` live in [contrib/upstream-prs/README.md](./contrib/upstream-prs/README.md).

### 4. Warm Single-Process Runners (Python `pytest` + TypeScript `Vitest` `vmThreads` + Jest `runCLI`)

Script: [bench/run-warm-runner-benchmark.ts](./bench/run-warm-runner-benchmark.ts) · Report: [bench/WARM_RUNNER_BENCHMARK_REPORT.md](./bench/WARM_RUNNER_BENCHMARK_REPORT.md)

| Benchmark Case | Ecosystem | Faults | Cold Subprocess | **Warm In-Memory** | **End-to-End Speedup** | Exact Kill Parity |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **`pallets/itsdangerous`** (`signer.py`) | `python-pytest` | 20 | `26.66s` | **`14.33s`** | **`1.86×`** *(up to `2.81×` across runs)* | **100% MATCH** (`0.85 = 0.85`) |
| **TypeScript Vitest** (`pricing.ts`) | `typescript-vitest` | 10 | `38.94s` | **`13.50s`** | **`2.88×`** *(up to `5.24×` across runs; ~`300ms`/mutant marginal)* | **100% MATCH** (`0.20 = 0.20`) |

### 5. Head-to-Head vs. Pure Syntactic AST & Live Auto-Verified Tests

- **Head-to-Head vs. Own Pure-AST Baseline** ([bench/ACH_VS_SYNTACTIC_REPORT.md](./bench/ACH_VS_SYNTACTIC_REPORT.md)): On 3 real 2026 `pallets/click` commits, our own pure syntactic AST baseline went blind (`0/0`) on 2 of 3 operator-free diffs while hybrid behavioral+LLM ACH caught `16` vs `7` proven gaps *(internal ablation vs. our own AST mutator, not a full benchmark against StrykerJS/mutmut)*.
- **Live LLM Auto-Verified 1-Click Tests** ([bench/ACH_LIVE_LLM_PROOF_REPORT.md](./bench/ACH_LIVE_LLM_PROOF_REPORT.md)): Across 3 real OSS repos, Conclave evaluated `10` live LLM semantic faults, proved `11` uncaught faults, and mechanically auto-verified **`6` runnable 1-click `pytest` tests** (`PASS` on PR, `FAIL` on injected bug).
- **Honest Negative Finding (Why We Dropped Autonomous Multi-Agent Repair)** ([bench/PUBLIC_OSS_BUGBENCH_REPORT.md](./bench/PUBLIC_OSS_BUGBENCH_REPORT.md)): On `N = 15` mined OSS commits, diff-mutation flagged `4/6` (`66.7%`) of silent AI-patch bugs, while blind multi-model cascade tied Best-of-2 (`p = 1.0`) at `+21.3%` token cost. We therefore discarded blind multi-agent cascade and focused 100% on **mechanically verified catching, verified 1-click fixes, and verified hardening**.

---

## Security & Threat Boundaries

See [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md) for explicit trust boundaries (strict CI-only attestation signing, credential-scrubbed mirror execution, and MCP-only scope of `@conclave/mcp-pin`).

## License

Apache-2.0 — see [LICENSE](./LICENSE).
