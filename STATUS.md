# Conclave — Project Status & Gate Ledger

Last Updated: **2026-10-22** (Phase 3 Hardened to SOTA + Phase 4 Learned Router & Zero-Transcript Failover Complete — Stopped at Gate 4)

---

## 1. Current Phase: Phase 4 — Learned Router, Causal-Blame Attribution & Zero-Transcript Failover

- **Gate Status:** **STOPPED AT GATE 4 — Awaiting User Approval to Start Phase 5 (Grok Build, Meta Muse, OpenCode & OpenClaw Gateway Adapters + Conformance Suite).**
- **Test & Benchmark Status:**
  - `pnpm run build`: **PASS** (All TypeScript project-reference packages compiled cleanly)
  - `pnpm run lint`: **PASS** (35 TypeScript files, 0 architectural or security violations)
  - `pnpm test`: **PASS** (10 test suites, 29/29 tests passing)
  - `pnpm run bench:phase1`: **PASS — Phase 1 Kill Criterion Satisfied** (`51.2%` faster critical-path time, `10/10` vs. `8/10` pass rate, `0.78x` cost vs. single-agent baseline).
  - `pnpm run bench:phase2`: **PASS — Gate 2 Seeded-Bug & False-Alarm Benchmark Satisfied** (`8/8` (`100%`) seeded security/boundary bugs caught vs. `0/8` (`0%`) for the deterministic-gates-only baseline; `100%` of noisy/hallucinated/tautological critic objections mechanically discarded with `0` false alarms leaked to the author).
  - `pnpm run bench:phase3`: **PASS — Phase 3 Kill Criterion Satisfied** (`+6` additional real correlated-blindspot bugs caught that the 1-on-1 Critic Loop missed [`6/6` vs `0/6`], including **2 minority-voter [1-of-4] wins** over a wrong 3-of-4 majority, `0` false divergences on key-order/float/timestamp noise, at **`1.51x` cost multiple** vs. the Phase 2 Critic Loop).
  - `pnpm run bench:phase4`: **PASS — Gate 4 Failover & Learned Routing Benchmark Satisfied** (`6/6` (`100%`) scenarios passed across `claude -> codex`, `codex -> agy`, `agy -> grok`, and multi-hop `claude -> codex -> grok`; **`6/6` (`100%`) zero lost work** across mid-task `429`/quota/timeout interruptions; **`6/6` (`100%`) zero raw transcript leakage** with max handoff note size of `320 tokens` vs `< 1,000 token` cap; **`6/6` (`100%`) Causal-Blame posterior protection**; and empirical role-prior override verified).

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
- [x] **SOTA Upgrade 1 — Automatic `.d.ts` Contract Signature Parser & Type-Directed Boundary/Fuzz Input Synthesizer (`synthesizeInputsFromContract`):** Automatically parses TypeScript contract signatures (`export declare function fn(...)`) and synthesizes boundary + seeded property-fuzz input tuples matching exact parameter arity and types when `customInputs` is omitted.
- [x] **SOTA Upgrade 2 — Counterexample Shrinking / Minimal Input Complexity Ranking (`computeInputComplexityScore`, `minimalDivergentInputArgsJson`):** Ranks divergent inputs by structural simplicity so the Tiebreaker and human reviewers always inspect the smallest counterexample first (e.g. `[2.5]` before complex array/object payloads).
- [x] **SOTA Upgrade 3 — Tiebreaker Hybrid Patch Synthesis (`synthesizedPatchFiles`, `tiebreakerSynthesizedFix`):** When all $N$ voters fail on disjoint edge cases, the Tiebreaker can synthesize a merged hybrid implementation verified inside its own isolated git worktree against both the deterministic gate suite and its executable assertion script.
- [x] **SOTA Upgrade 4 — Per-Input Execution Timeout Guard (`Promise.race` `2500ms`):** Prevents an infinite loop in one voter on one pathological input from hanging the $N \times M$ differential evaluation matrix; records `THROW:TimeoutError:INPUT_TIMEOUT` as a canonical equivalence key.

### Phase 4: Learned Router, Causal-Blame Attribution & Zero-Transcript Failover (Complete — Pending Gate 4 Sign-Off)
- [x] **Contextual Thompson Sampling & Posterior Mean Learned Router (`LearnedRouter` in `packages/core/src/router.ts`, ADR-0015):**
  - Cold-start role priors (`claude` for `core_logic`/`plan`, `codex` for `database`, `agy` for `ui`, `grok`/`muse` for `test`) represented as mild $\text{Beta}(\alpha_0, \beta_0)$ distributions that empirical outcomes automatically override (`overrodeDefaultRolePrior: true`).
  - Non-stationary exponential forgetting ($\gamma = 0.98$) so the router adapts rapidly to model regressions or pricing/latency changes.
  - Seeded Marsaglia-Tsang Gamma/Beta sampler (`DeterministicPrng`) for 100% reproducible Thompson Sampling exploration.
- [x] **Causal-Blame Attribution (`recordCausalOutcome`):**
  - Updates Worker $\beta$ **only** on `'worker_logic_fault'`.
  - Routes `'planner_contract_fault'`, `'critic_false_alarm'`, and `'environment_or_rate_limit_fault'` to their respective counters/cooldowns (`ignoredNonWorkerFaultCount`), **never** poisoning a worker model's quality posterior for upstream contract bugs or HTTP `429` rate limits.
- [x] **Direct Phase 3 Disagreement Map Feedback Loop (`ingestDisagreementMapReport`):**
  - Automatically ingests `DisagreementMapReport.voterReliability` records to reward voters in the winning equivalence class and penalize divergent voters.
- [x] **Zero-Transcript Task-Boundary Failover Engine (`FailoverOrchestrator` in `packages/gates/src/failover.ts`, ADR-0009):**
  - Preserves 100% of valid partial worktree files across single-hop (`claude -> codex`, `codex -> agy`, `agy -> grok`) and multi-hop (`claude -> codex -> grok`) mid-task `429`/quota/timeout interruptions (`zeroLostWorkVerified === true`).
  - Mechanically scrubs any out-of-bounds partial file writes (`verifyDiffOwnership`) before handing the worktree to the backup provider.
  - Builds a compact `< 1,000 token` `SemanticHandoffNote` (`contractCommitSha`, `intent`, `decisions`, `filesPreservedFromPreviousAttempt`, `partialUnifiedDiff`, `remainingWork`, `rawTranscriptIncluded: false`) and mechanically verifies zero raw transcript leakage (`verifyZeroRawTranscriptLeakage`).

---

## 3. Explicit Stubs & Items Deferred to Later Phases (No Hidden Placeholders)

- **Grok Build, Meta Muse, OpenCode, and OpenClaw Gateway Live Adapters & Conformance Suite:** Scheduled for **Phase 5** (next phase).
- **Speculative Execution, Failure-to-Skill Compiler, Clean-Room Site-Study Mode, and 50-Run Load/Chaos Suites:** Scheduled for **Phase 6**.
- **Production Readiness Docs, SLOs, Runbooks, Release Signing, and Human-Only Checklist:** Scheduled for **Phase 7**.

---

## 4. Known Issues & Risks at Gate 4

1. **Cold-Start Exploration Variance Under Thompson Sampling:** Before sufficient tasks (`< 5` runs per task type) have executed in a new workspace, Thompson Sampling (`useThompsonSampling: true`) may occasionally sample an exploratory non-default provider. Conclave mitigates this by defaulting deterministic orchestration to Posterior Mean mode (`useThompsonSampling: false`) unless exploration is explicitly enabled, and by seeding the sampler deterministically when enabled.
2. **Partial File Syntax Integrity on Mid-Write Crash:** While `FailoverOrchestrator` preserves in-scope files written before an HTTP `429` or timeout and includes their exact `partialUnifiedDiff` in the `SemanticHandoffNote`, an interrupted provider could theoretically leave a half-written syntax error in a file. Conclave mitigates this by including the full `partialUnifiedDiff` in the `< 1,000 token` handoff note and running the full deterministic gate suite (`ownership_check`, `boundary_check`, `typecheck`, `lint`, `test`, `build`) after the backup provider finishes.

---

## 5. Decisions Needing Your Confirmation to Pass Gate 4

1. **Approve Phase 3 SOTA Hardening + Phase 4 Learned Router & Zero-Transcript Failover Report:** Confirm acceptance of the Phase 3 SOTA upgrades and the Phase 4 Benchmark Report in [`bench/PHASE4_BENCHMARK_REPORT.md`](./bench/PHASE4_BENCHMARK_REPORT.md) (`6/6` failover & routing scenarios passed, `0` lost files across single-hop and multi-hop failovers, `0` raw transcript leaks, max handoff `320 tokens`, and `100%` causal-blame worker posterior protection).
2. **Proceed to Phase 5 (New Adapters: Grok Build, Meta Muse, OpenCode, OpenClaw Gateway + Adapter Conformance Suite):** Confirm approval to begin **Phase 5**.
