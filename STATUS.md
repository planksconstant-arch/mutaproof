# Conclave — Project Status & Gate Ledger

Last Updated: **2026-10-22** (Phase 4 Hardened to SOTA + Phase 5 Adapters & Conformance Suite Complete — Stopped at Gate 5)

---

## 1. Current Phase: Phase 5 — New Adapters (Grok Build, Meta Muse, OpenCode, OpenClaw Gateway) & Conformance Suite

- **Gate Status:** **STOPPED AT GATE 5 — Awaiting User Approval to Start Phase 6 (Speculative Execution, Failure-to-Skill Compiler, Clean-Room Site-Study Mode & 50-Run Load/Chaos Suites).**
- **Test & Benchmark Status:**
  - `pnpm run build`: **PASS** (All TypeScript project-reference packages compiled cleanly)
  - `pnpm run lint`: **PASS** (42 TypeScript files, 0 architectural or security violations)
  - `pnpm test`: **PASS** (All Phase 1–5 unit, integration, and conformance suites passing)
  - `pnpm run bench:phase1`: **PASS — Phase 1 Kill Criterion Satisfied** (`51.2%` faster critical-path time, `10/10` vs. `8/10` pass rate, `0.78x` cost vs. single-agent baseline).
  - `pnpm run bench:phase2`: **PASS — Gate 2 Seeded-Bug & False-Alarm Benchmark Satisfied** (`8/8` (`100%`) seeded security/boundary bugs caught vs. `0/8` (`0%`) for the deterministic-gates-only baseline; `100%` of noisy/hallucinated/tautological critic objections mechanically discarded with `0` false alarms leaked to the author).
  - `pnpm run bench:phase3`: **PASS — Phase 3 Kill Criterion Satisfied** (`+6` additional real correlated-blindspot bugs caught that the 1-on-1 Critic Loop missed [`6/6` vs `0/6`], including **2 minority-voter [1-of-4] wins** over a wrong 3-of-4 majority, `0` false divergences on key-order/float/timestamp noise, at **`1.51x` cost multiple** vs. the Phase 2 Critic Loop).
  - `pnpm run bench:phase4`: **PASS — Gate 4 Failover & Learned Routing Benchmark Satisfied** (`6/6` (`100%`) scenarios passed across `claude -> codex`, `codex -> agy`, `agy -> grok`, and multi-hop `claude -> codex -> grok`; **`6/6` (`100%`) zero lost work**; **`6/6` (`100%`) zero raw transcript leakage**; **`6/6` (`100%`) Causal-Blame posterior protection**; plus SOTA Torn-Write AST/Syntax Quarantine & Hierarchical Complexity-Tier Routing).
  - `pnpm run bench:phase5`: **PASS — Gate 5 Universal 7-Adapter 5-Method Conformance Matrix Satisfied** (`7/7` (`100%`) adapters passed `health()`, `run_task()`, `report_usage()`, `report_limits()`, and `cancel()` in `5ms–9ms`; `7/7` (`100%`) sub-agent fan-out disablement & runtime stream watchdog verified; Meta Muse regional geo-restriction guard (`EU`/`UK`/`BR`) verified; OpenClaw Gateway human chat front-door (`/task`, `/approve`, portable `SKILL.md` sync) verified).

---

## 2. Completed Phases & Deliverables

### Phase 0: Discovery, Competitive Research & Architecture (Approved)
- [x] Deep competitive & moat research documented in [`docs/COMPETITIVE_RESEARCH_AND_MOAT.md`](./docs/COMPETITIVE_RESEARCH_AND_MOAT.md).
- [x] Paperclip extension audit & Provider Terms Matrix documented in [`docs/PROVIDERS.md`](./docs/PROVIDERS.md).
- [x] System Architecture (`docs/ARCHITECTURE.md`), Threat Model (`docs/THREAT_MODEL.md`), Risk Register (`docs/RISKS.md`), Adapter Interface (`docs/ADAPTER_INTERFACE.md`), and ADRs `0001`–`0015`.

### Phase 1: Walking Skeleton + SOTA Hardening (Complete & Approved)
- [x] Sound Glob Prefix + Suffix + Segment Intersection (`globsOverlap`), Symbol-Level Producer $\rightarrow$ Consumer Dataflow Ordering (`exportsSymbols` / `importsSymbols`), Mechanical Module Import & Contract Non-Shadowing Gate (`verifyModuleBoundaries`), Recursive Read-Only Contract Locking, Per-Worktree Ephemeral SQLite DB, and Hardened Docker Sandbox Builder (`buildDockerSandboxArgs`).
- [x] 10-Task Parallel Benchmark (`bench/PHASE1_BENCHMARK_REPORT.md`): `10/10` pass rate vs `8/10` single-agent baseline, `51.2%` critical-path speedup, `0.78x` cost multiple.

### Phase 2: Verification — Evidence-Bound Cross-Family Critics + SOTA Hardening (Complete & Approved)
- [x] Anti-Tautology SUT-Coupling Verification (`verifyEvidenceTargetsCandidate`), Double-Execution Determinism Check (`flaky_non_reproducible_evidence`), Permanent Regression Test Promotion (`promotedRegressionTests`), and Empirical Bayesian Critic Precision Tracker (`CriticPrecisionTracker`).
- [x] 8-Task Seeded Bug & False-Alarm Benchmark (`bench/PHASE2_BENCHMARK_REPORT.md`): `8/8 (100%)` bugs caught, `6/6 (100%)` false alarms discarded.

### Phase 3: Disagreement Map — Property-Guided N-Version Differential Testing + SOTA Hardening (Complete & Approved)
- [x] Automatic `.d.ts` Contract Signature Parser & Type-Directed Boundary/Fuzz Input Synthesizer (`synthesizeInputsFromContract`), Counterexample Shrinking / Minimal Input Complexity Ranking (`computeInputComplexityScore`), Tiebreaker Hybrid Patch Synthesis (`synthesizedPatchFiles` / `tiebreakerSynthesizedFix`), and Per-Input Execution Timeout Guard (`2500ms`).

### Phase 4: Learned Router, Causal-Blame Attribution & Zero-Transcript Failover + SOTA Hardening (Complete & Approved)
- [x] **SOTA Upgrade 1 — Hierarchical Empirical-Bayes Complexity-Stratified Routing (`inferTaskComplexityTier`, `getOrCreateTierBucket`):** Classifies tasks into `'low' | 'medium' | 'high'` complexity from token estimates, `writeGlobs` breadth, symbol coupling, and domain risk keywords, and shrinks fine-grained `(adapter, taskType, complexityTier)` posteriors toward parent `(adapter, taskType)` posteriors ($w = \frac{n}{n + \kappa}$).
- [x] **SOTA Upgrade 2 — Dynamic Budget-Pressure & Deadline-Aware Pareto Scaling (`effectiveLambdaCost`, `effectiveLambdaLatency`):** Smoothly scales $\lambda_{\text{cost}}$ and $\lambda_{\text{latency}}$ (up to $3\times$) as `remainingBudgetRatio` or `remainingTimeRatio` tightens so the router shifts automatically along the Pareto frontier toward cost-efficient models before exhausting the run budget.
- [x] **SOTA Upgrade 3 — Tamper-Evident Cross-Run State Persistence (`exportState` / `importState`):** Serializes and restores all learned posteriors and causal fault counters with a deterministic SHA-256 integrity hash (`integritySha256`), rejecting tampered snapshots.
- [x] **SOTA Upgrade 4 — Torn-Write AST/Syntax Checkpoint Verification (`verifyPreservedFileSyntax`, `tornWriteFilesRolledBack`) + Full `Phase1Orchestrator` Integration:** On mid-task `429`/timeout interruptions, verifies every touched file with `node --check` / delimiter balance; intact files remain on disk, while truncated half-written files are automatically rolled back from the worktree and attached as bounded `tornWriteSnippets` so the backup model never inherits broken syntax.

### Phase 5: New Adapters (Grok Build, Meta Muse, OpenCode, OpenClaw Gateway) & Conformance Suite (Complete — Pending Gate 5 Sign-Off)
- [x] **xAI Grok Build Adapter (`GrokBuildAdapter` in `packages/adapters/src/grok-adapter.ts`):**
  - Supports headless CLI (`grok -p <prompt> --output-format streaming-json`) and ACP mode (`--acp`) with `XAI_API_KEY` authentication.
  - Enforces single-worker execution via `--no-subagents --max-subagents 0`, `GROK_DISABLE_SUBAGENTS=1`, AND a real-time JSONL stream watchdog (`detectIllegalSubagentFanout`) that terminates the child process immediately on `SUBAGENT_FANOUT_VIOLATION`.
- [x] **Meta Muse Adapter (`MetaMuseAdapter` in `packages/adapters/src/muse-adapter.ts`):**
  - Supports Meta Model API (`https://api.llama.com/compat/v1`) and OpenCode CLI runner (`--model meta/muse-spark`) with `MODEL_API_KEY` authentication.
  - Enforces regional geo-restriction checks (`verifyMuseRegionAllowed`: blocks `EU`/`EEA`/`UK`/`BR` pre-egress with `status: 'geo_restricted'`, `exitCode: 451`) and runtime sub-agent fan-out suppression (`MUSE_DISABLE_CONCURRENT_AGENTS=1`).
- [x] **OpenCode Multi-Provider CLI Adapter (`OpenCodeAdapter` in `packages/adapters/src/opencode-adapter.ts`):**
  - Wraps `opencode run <prompt> --format json --model <provider>/<model>` with skill file injection, secret redaction, and sub-agent disablement.
- [x] **OpenClaw Messaging Gateway Adapter (`OpenClawGatewayAdapter` in `packages/adapters/src/openclaw-adapter.ts`):**
  - Implements Paperclip's human-facing chat front door (`handleInboundChatCommand` for `/task`, `/approve`, `/reject`, `/status`; `dispatchApprovalCardToChat` for gated approvals; and `syncPortableSkillFile` for portable `SKILL.md` synchronization across OpenClaw, Grok Build, and Claude Code) plus full 5-method `ProviderAdapter` conformance.
- [x] **Universal 7-Adapter 5-Method Conformance Suite (`packages/adapters/test/conformance.test.ts` & `bench/PHASE5_BENCHMARK_REPORT.md`):**
  - Verifies `health()`, `run_task()` (with live secret redaction), `report_usage()`, `report_limits()`, and mid-flight `cancel()` (`5ms–9ms` termination latency, `exitCode: 130`) across all 7 registered adapters (`7/7 = 100%`).

---

## 3. Explicit Stubs & Items Deferred to Later Phases (No Hidden Placeholders)

- **Speculative Execution, Failure-to-Skill Compiler, Clean-Room Site-Study Mode, and 50-Run Load/Chaos Suites:** Scheduled for **Phase 6** (next phase).
- **Production Readiness Docs, SLOs, Runbooks, Release Signing, and Human-Only Checklist:** Scheduled for **Phase 7**.

---

## 4. Known Issues & Risks at Gate 5

1. **Vendor CLI Flag Evolution (`grok`, `opencode`, `agy`):** Vendor CLIs occasionally rename headless flags across minor releases. Conclave mitigates this by pinning supported semver ranges (`pinnedVersionRange`) in `capabilities()`, checking `versionMatchesPin` in `health()`, and layering both CLI flags (`--no-subagents`), environment variables (`GROK_DISABLE_SUBAGENTS=1`), and the runtime JSONL stream watchdog (`detectIllegalSubagentFanout`) so sub-agent fan-out remains bounded even if a CLI flag changes.
2. **Meta Muse Regional Restrictions (`EU`/`UK`/`BR`):** Users located in EU/EEA, UK, or Brazil cannot legally invoke the Meta Model API (`api.llama.com`). Conclave's `verifyMuseRegionAllowed` guard detects restricted regions in `health()` (`regionAllowed: false`) and marks `muse_api` ineligible in `LearnedRouter` so tasks route seamlessly to `claude_local`, `codex_local`, `agy_local`, or `grok_build`.

---

## 5. Decisions Needing Your Confirmation to Pass Gate 5

1. **Approve Phase 4 SOTA Hardening + Phase 5 Adapters & Conformance Report:** Confirm acceptance of the Phase 4 SOTA upgrades and the Phase 5 Universal 7-Adapter Conformance Report in [`bench/PHASE5_BENCHMARK_REPORT.md`](./bench/PHASE5_BENCHMARK_REPORT.md) (`7/7` adapters passing all 5 methods, `7/7` anti-fanout verified, Meta Muse geo-restriction verified, OpenClaw chat front-door verified).
2. **Proceed to Phase 6 (Speculative Execution, Failure-to-Skill Compiler, Clean-Room Site-Study Mode + 50-Run Load & Chaos Suites):** Confirm approval to begin **Phase 6**.
