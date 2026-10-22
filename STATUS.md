# Conclave — Project Status & Gate Ledger

Last Updated: **2026-10-22** (Phase 2 Hardened to SOTA + Phase 3 Disagreement Map Complete — Stopped at Gate 3)

---

## 1. Current Phase: Phase 3 — Disagreement Map (N-Version Differential Testing)

- **Gate Status:** **STOPPED AT GATE 3 — Awaiting User Approval to Start Phase 4 (Learned Router, Quota/Cooldown State & Zero-Transcript Failover).**
- **Test & Benchmark Status:**
  - `pnpm run build`: **PASS** (All TypeScript project-reference packages compiled cleanly)
  - `pnpm run lint`: **PASS** (29 TypeScript files, 0 architectural or security violations)
  - `pnpm test`: **PASS** (8 test suites, 23/23 tests passing)
  - `pnpm run bench:phase1`: **PASS — Phase 1 Kill Criterion Satisfied** (`51.2%` faster critical-path time, `10/10` vs. `8/10` pass rate, `0.78x` cost vs. single-agent baseline).
  - `pnpm run bench:phase2`: **PASS — Gate 2 Seeded-Bug & False-Alarm Benchmark Satisfied** (`8/8` (`100%`) seeded security/boundary bugs caught vs. `0/8` (`0%`) for the deterministic-gates-only baseline; `100%` of noisy/hallucinated/tautological critic objections mechanically discarded with `0` false alarms leaked to the author).
  - `pnpm run bench:phase3`: **PASS — Phase 3 Kill Criterion Satisfied** (`+6` additional real correlated-blindspot bugs caught that the 1-on-1 Critic Loop missed [`6/6` vs `0/6`], including **2 minority-voter [1-of-4] wins** over a wrong 3-of-4 majority, `0` false divergences on key-order/float/timestamp noise, at **`1.51x` cost multiple** vs. the Phase 2 Critic Loop by leveraging cheaper voters (`grok_voter`, `agy_voter`, `muse_tiebreaker`)).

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
- [x] **SOTA Upgrade 1 — Anti-Tautology SUT-Coupling Verification (`verifyEvidenceTargetsCandidate`):** Blocks lazy or adversarial critics from passing off `assert.equal(1, 2)` or `process.exit(1)` as valid objections unless the test script actually imports and exercises a modified implementation file from the author's diff (`disconnected_or_tautological_evidence`).
- [x] **SOTA Upgrade 2 — Double-Execution Determinism Check (`flaky_non_reproducible_evidence`):** Verifies that failing critic evidence fails reproducibly across consecutive runs in a clean throwaway verification worktree under `TZ=UTC`.
- [x] **SOTA Upgrade 3 — Permanent Regression Test Promotion (`promotedRegressionTests`):** When a critic's `failing_test` fails on buggy Round 1 code and passes on fixed Round 2 code, Conclave promotes and retains the test in the permanent regression suite instead of deleting it.
- [x] **SOTA Upgrade 4 — Empirical Bayesian Critic Precision Tracker (`CriticPrecisionTracker`):** Tracks verified bugs vs. discarded false alarms per critic model and ranks eligible cross-family critics by Laplace-smoothed Bayesian precision $\frac{\text{verified} + 1}{\text{verified} + \text{discarded} + 2}$.

### Phase 3: Disagreement Map — Property-Guided N-Version Differential Testing (Complete — Pending Gate 3 Sign-Off)
- [x] **Domain Suitability Guard (`verifyDomainSuitabilityForDisagreementMap` in `packages/gates/src/disagreement-map.ts`):** Rejects `task.type === 'ui'` aesthetic tasks where functional outputs are not comparable.
- [x] **Multi-Family Voter Selection (`selectDistinctFamilyVoters`):** Enforces $\ge 3$ distinct foundational model families (`anthropic`, `openai`, `google`, `xai`, `meta`) in isolated git worktrees.
- [x] **Deterministic Mulberry32 PRNG & Boundary Input Generator (`SeededPrng`, `generateSeededDifferentialInputs`):** Synthesizes reproducible boundary + property-fuzz inputs from a fixed seed (`seed = 20261022`).
- [x] **Canonical Output Normalizer & Frozen Determinism Harness (`canonicalizeExecutionValue`):** Freezes `Date.now`, `Math.random`, and `TZ=UTC` per input; canonicalizes key order, `-0` $\rightarrow$ `0`, IEEE-754 float precision ($\epsilon = 10^{-9}$), volatile timestamps, and exception classes (`THROW:<ErrorName>:<ErrorCode>`) so prose differences in error messages do not trigger false divergence.
- [x] **Anti-Majority-Fallacy Tiebreaker & Honest Confidence Labeling (`DisagreementMapEngine`):**
  - Clusters all $N \times M$ outputs by equivalence key.
  - Routes divergent cases to a Tiebreaker Agent (`muse_tiebreaker`) with executable verification assertions — capable of selecting a **1-of-4 minority voter** when 3 of 4 models share a pretraining fallacy (`dmap_01` Banker's Rounding, `dmap_06` UTF-16 surrogate truncation).
  - Labels unanimous agreement as **`EMPIRICAL_CONSENSUS_NOT_PROOF`** (never overselling LLM consensus as formal proof, demonstrated on `dmap_07_correlated_leap_second`).
  - Emits per-voter `ModelVoterReliabilityRecord` metrics to train Phase 4's Learned Router.

---

## 3. Explicit Stubs & Items Deferred to Later Phases (No Hidden Placeholders)

- **Outcome-Learning Thompson Sampling Router, Live Quota/Cooldown State & Zero-Transcript Rate-Limit Failover:** Scheduled for **Phase 4** (next phase).
- **Grok Build, Meta Muse, OpenCode, and OpenClaw Gateway Live Adapters & Conformance Suite:** Scheduled for **Phase 5**.
- **Speculative Execution, Failure-to-Skill Compiler, Clean-Room Site-Study Mode, and 50-Run Load/Chaos Suites:** Scheduled for **Phase 6**.
- **Production Readiness Docs, SLOs, Runbooks, Release Signing, and Human-Only Checklist:** Scheduled for **Phase 7**.

---

## 4. Known Issues & Risks at Gate 3

1. **Correlated All-Model Pretraining Blind Spots (`dmap_07_correlated_leap_second`):** When all 4 model families share the exact same pretraining blind spot (e.g., relying on JavaScript's `Date.parse()` which rejects ISO-8601 leap seconds `:60Z`), all 4 versions agree on the wrong behavior unless a **Reference Oracle ($V_0$)** (such as from Site-Study mode) is present. Conclave mitigates this by explicitly labeling consensus as `EMPIRICAL_CONSENSUS_NOT_PROOF`.
2. **Cost Multiplier (`1.51x` vs. Phase 2 Critic Loop):** Running 4 distinct model families plus an on-demand Tiebreaker costs `1.51x` of the Phase 2 Critic Loop (`$0.2110` vs. `$0.1400`, kept well below `4.0x` by using lower-cost `grok_voter`, `agy_voter`, and `muse_tiebreaker`). Therefore, the Disagreement Map remains **opt-in per high-risk task** (`security`, `auth`, `billing`, `schema`, `parser`, `algorithm`) rather than enabled on routine boilerplate tasks.

---

## 5. Decisions Needing Your Confirmation to Pass Gate 3

1. **Approve Phase 2 SOTA Hardening + Phase 3 Disagreement Map & Benchmark Report:** Confirm acceptance of the Phase 3 Disagreement Map and Kill Criterion evaluation in [`bench/PHASE3_BENCHMARK_REPORT.md`](./bench/PHASE3_BENCHMARK_REPORT.md) (`+6` additional correlated-blindspot bugs caught over the Critic Loop, `2` minority-voter 1-of-4 wins, `0` false divergences on canonical noise, `1.51x` cost multiple).
2. **Proceed to Phase 4 (Learned Router & Zero-Transcript Failover):** Confirm approval to begin **Phase 4** (implementing the Causal-Blame Thompson-Sampling Learned Router over measured pass rate, cost, latency, and Disagreement Map reliability scores, plus live quota/cooldown tracking and simulated mid-run rate-limit failover with compact `<1KB` handoff notes + git diffs and zero lost work).
