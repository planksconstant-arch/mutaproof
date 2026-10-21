# Conclave — Project Status & Gate Ledger

Last Updated: **2026-10-21** (Phase 1 Gate — Walking Skeleton Complete)

---

## 1. Current Phase: Phase 1 — Walking Skeleton

- **Gate Status:** **STOPPED AT GATE 1 — Awaiting User Approval to Start Phase 2 (Verification / Evidence-Bound Critics).**
- **Test & Benchmark Status:**
  - `pnpm run build`: **PASS** (6 TypeScript project-reference packages compiled cleanly)
  - `pnpm run lint`: **PASS** (22 TypeScript files, 0 architectural or security violations)
  - `pnpm test`: **PASS** (6 test suites, 14/14 tests passing)
  - `pnpm run bench:phase1`: **PASS — Kill Criterion Satisfied** (51.2% faster critical-path time, 10/10 vs. 8/10 pass rate, at **0.78x cost** vs. single-agent baseline, well under the $\le 1.50\times$ ceiling).

---

## 2. Completed Phases & Deliverables

### Phase 0: Discovery, Competitive Research & Architecture (Approved)
- [x] Deep competitive & moat research documented in [`docs/COMPETITIVE_RESEARCH_AND_MOAT.md`](./docs/COMPETITIVE_RESEARCH_AND_MOAT.md).
- [x] Paperclip extension audit & Provider Terms Matrix documented in [`docs/PROVIDERS.md`](./docs/PROVIDERS.md).
- [x] System Architecture (`docs/ARCHITECTURE.md`), Threat Model (`docs/THREAT_MODEL.md`), Risk Register (`docs/RISKS.md`), Adapter Interface (`docs/ADAPTER_INTERFACE.md`), and ADRs `0001`–`0015`.

### Phase 1: Walking Skeleton (Complete — Pending Gate 1 Sign-Off)
- [x] **Monorepo & CI Setup:** Configured `pnpm` workspaces (`allowBuilds: esbuild: true`), strict Node 24 TypeScript (`tsconfig.base.json`), Vitest test runner (`vitest.config.ts`), security/citation linter (`scripts/lint.mjs`), and GitHub Actions CI (`.github/workflows/ci.yml`).
- [x] **`@conclave/core` (`packages/core/`):**
  - Compilable Contract-First DAG Compiler & Automatic Conflict Serializer (`src/dag.ts`): automatically inserts dependency edges when `writeGlobs` or `resources` overlap, enforces Single Owner Per Phase for shared config files (`package.json`, lockfiles, schemas), and validates post-attempt diffs against `ownership.yaml`.
  - Two-Phase Hierarchical Budget Ledger (`src/budget.ts`): enforces `maxDepth <= 3`, `maxFanout <= 4`, upfront reservations, and post-attempt settlement.
  - Synchronous Secret Scanner & SHA-256 Hash-Chained Audit Log (`src/audit.ts`).
  - Pre-Run Provider Disclosure & Exclusion Gate (`src/disclosure.ts`).
- [x] **`@conclave/paperclip-bridge` (`packages/paperclip-bridge/`):**
  - Implements `@paperclipai/adapter-utils`-compatible `ServerAdapterModule` (`execute`, `test`, `parse`), `toPaperclipServerAdapter()`, and `PaperclipControlPlane` (org chart agents, issues/tickets, budget spend tracking, and human approval gates).
- [x] **`@conclave/adapters` (`packages/adapters/`):**
  - `ClaudeCodeAdapter` (`claude -p --bare --output-format stream-json --disallowedTools Agent,Task`, citing `https://code.claude.com/docs`).
  - `AntigravityCliAdapter` (`agy -p --output-format stream-json --sandbox`, citing `https://antigravity.google/docs/cli/headless`, with explicit handling of `agy`'s soft-deny exit-0 gotcha).
  - `CodexCliAdapter` (`codex exec --json --sandbox workspace-write --ephemeral`, citing `https://developers.openai.com/codex/noninteractive`).
  - `ScriptedWorkerAdapter` for deterministic worktree integration testing and benchmark runs.
- [x] **`@conclave/sandbox` (`packages/sandbox/`):**
  - `WorktreeSandboxManager`: creates real git worktrees per attempt, disables git hooks (`core.hooksPath` pointing to an empty directory), locks `contract/` read-only inside worker worktrees, allocates isolated port ranges, and merges branches in topological DAG order.
- [x] **`@conclave/gates` (`packages/gates/`):**
  - `DeterministicGateRunner`: strips all model API keys from the environment before running `ownership_check`, `contract_check`, `typecheck`, `lint`, `test`, and `build`.
  - `Phase1Orchestrator`: end-to-end Walking Skeleton orchestrator producing the `UnifiedDiffReport`.
- [x] **`@conclave/bench` (`bench/`):**
  - 10 real multi-module software engineering tasks benchmarked in [`bench/PHASE1_BENCHMARK_REPORT.md`](./bench/PHASE1_BENCHMARK_REPORT.md) and [`bench/phase1-results.json`](./bench/phase1-results.json).

---

## 3. Explicit Stubs & Items Deferred to Later Phases (No Hidden Placeholders)

- **Cross-Family CEGAR Critic Loop:** Scheduled for **Phase 2** (not yet wired into `Phase1Orchestrator`).
- **Disagreement Map (N-Version Differential Testing):** Scheduled for **Phase 3**.
- **Outcome-Learning Thompson Sampling Router & Rate-Limit Failover:** Scheduled for **Phase 4** (Phase 1 uses round-robin / explicit `preferredAdapter` assignment).
- **Grok Build, Meta Muse, and OpenClaw Adapters:** Scheduled for **Phase 5**.
- **Docker Container Wrapper around Git Worktrees:** In Phase 1 local mode, workers execute in isolated git worktrees with disabled git hooks, read-only `contract/` files, and credential-scrubbed gate processes; full per-attempt Docker container wrapping and chaos/escape testing are scheduled for **Phase 6**.

---

## 4. Known Issues & Operational Observations

1. **Windows NTFS `git worktree` I/O Overhead:** Creating 3–4 git worktrees per task on Windows NTFS takes ~350–600ms of local disk I/O. On real 30–120s LLM tasks this is <1% overhead, whereas on sub-second scripted unit tests it dominates raw process time.
2. **Multi-Wave Integration Worktree Naming (Fixed in Phase 1):** When automatic conflict serialization split `bench_07` into 2 waves, reusing the same partial integration branch name caused a `git worktree add` collision. Fixed by scoping intermediate wave integration branches to `${runId}_wave_${waveIdx}`.

---

## 5. Decisions Needing Your Confirmation to Pass Gate 1

1. **Approve Phase 1 Gate & Benchmark Report:** Confirm acceptance of the Phase 1 Walking Skeleton and the 10-task benchmark results in [`bench/PHASE1_BENCHMARK_REPORT.md`](./bench/PHASE1_BENCHMARK_REPORT.md) (`51.2%` critical-path speedup, `10/10` vs. `8/10` verified pass rate, `0.78x` cost multiple).
2. **Proceed to Phase 2 (Verification — Evidence-Bound Critics):** Confirm approval to begin **Phase 2** (implementing the Cross-Family CEGAR Critic Loop, mechanical test/repro validation in a clean sandbox before author notification, 2-round cap, escalation, and the seeded-bug benchmark suite comparing bugs caught vs. false alarms vs. deterministic-gates-only baseline).
