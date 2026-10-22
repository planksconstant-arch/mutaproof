# Conclave — Project Status & Gate Ledger

Last Updated: **2026-10-22** (Phase 1 Hardened to SOTA + Phase 2 Verification Complete — Stopped at Gate 2)

---

## 1. Current Phase: Phase 2 — Verification (Evidence-Bound Cross-Family Critics)

- **Gate Status:** **STOPPED AT GATE 2 — Awaiting User Approval to Start Phase 3 (Disagreement Map / N-Version Differential Testing).**
- **Test & Benchmark Status:**
  - `pnpm run build`: **PASS** (All TypeScript project-reference packages compiled cleanly)
  - `pnpm run lint`: **PASS** (25 TypeScript files, 0 architectural or security violations)
  - `pnpm test`: **PASS** (7 test suites, 19/19 tests passing)
  - `pnpm run bench:phase1`: **PASS — Phase 1 Kill Criterion Satisfied** (`51.2%` faster critical-path time, `10/10` vs. `8/10` pass rate, `0.78x` cost vs. single-agent baseline).
  - `pnpm run bench:phase2`: **PASS — Gate 2 Seeded-Bug & False-Alarm Benchmark Satisfied** (`8/8` (`100%`) seeded security/boundary bugs caught vs. `0/8` (`0%`) for the deterministic-gates-only baseline; `6/6` (`100%`) noisy/hallucinated critic objections mechanically discarded with `0` false alarms leaked to the author).

---

## 2. Completed Phases & Deliverables

### Phase 0: Discovery, Competitive Research & Architecture (Approved)
- [x] Deep competitive & moat research documented in [`docs/COMPETITIVE_RESEARCH_AND_MOAT.md`](./docs/COMPETITIVE_RESEARCH_AND_MOAT.md).
- [x] Paperclip extension audit & Provider Terms Matrix documented in [`docs/PROVIDERS.md`](./docs/PROVIDERS.md).
- [x] System Architecture (`docs/ARCHITECTURE.md`), Threat Model (`docs/THREAT_MODEL.md`), Risk Register (`docs/RISKS.md`), Adapter Interface (`docs/ADAPTER_INTERFACE.md`), and ADRs `0001`–`0015`.

### Phase 1: Walking Skeleton + SOTA Hardening (Complete & Approved)
- [x] **SOTA Upgrade 1 — Sound Glob Prefix + Suffix + Segment Intersection (`packages/core/src/dag.ts`):** Eliminates false-positive conflict serialization when two tasks share a directory prefix (`src/**`) but have disjoint file suffixes (`src/**/*.service.ts` vs. `src/**/*.test.ts`).
- [x] **SOTA Upgrade 2 — Symbol-Level Dataflow Dependency Inference (`packages/core/src/dag.ts`):** Automatically infers topological edges ($T_{\text{producer}} \rightarrow T_{\text{consumer}}$) from `exportsSymbols` / `importsSymbols` and rejects duplicate symbol export collisions before any worker runs.
- [x] **SOTA Upgrade 3 — Mechanical Module Import & Contract Non-Shadowing Verifier (`verifyModuleBoundaries` in `packages/core/src/dag.ts`):** Blocks workers from importing private modules across sibling worker boundaries or shadowing runtime constants exported by `contract/**`.
- [x] **SOTA Upgrade 4 — Recursive Read-Only Contract Locking, Per-Worktree Ephemeral SQLite DB, and Hardened Docker Sandbox Builder (`packages/sandbox/src/index.ts`):** Provisions `.conclave-ephemeral/<task>.sqlite` (excluded via worktree `info/exclude` so it never pollutes `git diff`), recursively locks nested `contract/**` subdirectories read-only, and generates `--network=none --pids-limit=256 --security-opt=no-new-privileges` container args with `:ro` contract mounts.
- [x] **10-Task Parallel Benchmark (`bench/PHASE1_BENCHMARK_REPORT.md`):** `10/10` pass rate vs `8/10` single-agent baseline, `51.2%` critical-path speedup, `0.78x` cost multiple.

### Phase 2: Verification — Evidence-Bound Cross-Family Critics (Complete — Pending Gate 2 Sign-Off)
- [x] **Strict Cross-Family Critic Selection (`selectCrossFamilyCriticAdapter` in `packages/gates/src/critic.ts`):** Enforces `critic.capabilities().family !== author.capabilities().family` (ADR-0007) and rejects same-family self-review.
- [x] **Bounded Critic Input (`buildBoundedCriticPrompt` in `packages/gates/src/critic.ts`):** Passes only `contractFiles + taskSpec + unifiedDiff + gateReport` — never raw author conversation transcripts or chain-of-thought.
- [x] **Mechanical CEGAR Evidence Verifier (`EvidenceBoundCriticVerifier` in `packages/gates/src/critic.ts`):**
  - Materializes a clean throwaway git worktree detached at the candidate commit (`createCriticVerificationWorktree`).
  - Mechanically executes the critic's attached `failing_test`, `repro_command`, or `counterexample` inside `DeterministicGateRunner` with all model API keys scrubbed.
  - Automatically discards subjective nitpicks/warnings (`non_blocking_severity`), prose-only objections (`missing_executable_evidence`), path-tampering attempts (`illegal_evidence_target_path`), broken critic scripts (`malformed_critic_test`), and hallucinated objections whose test actually **passes** (`exitCode === 0`) on the candidate code (`evidence_did_not_fail_on_candidate`).
- [x] **Hard 2-Round Cap & Escalation Ladder (`CriticLoopOrchestrator` in `packages/gates/src/critic.ts`):**
  - Caps author-critic revisions at 2 rounds (never loops infinitely).
  - Escalates unresolved verified defects after Round 2 to the **Squad Lead** (`leadAdapter`), and if still unresolved, to a **Human Approval Gate** (`PaperclipControlPlane.requestHumanApproval`).
- [x] **Phase 2 Seeded-Bug & False-Alarm Benchmark (`bench/run-phase2-benchmark.ts`, `bench/PHASE2_BENCHMARK_REPORT.md`, `bench/phase2-results.json`):**
  - Evaluates 8 subtle seeded security/boundary bugs (`__proto__` pollution, HMAC buffer length crash, SQL backslash/null-byte injection, negative/NaN rate-limit bypass, JWT `alg: "none"`, sibling path prefix traversal, lost remainder pennies, and shallow-clone mutation leak) plus 4 noisy/hallucinating critic stress cases.

---

## 3. Explicit Stubs & Items Deferred to Later Phases (No Hidden Placeholders)

- **Disagreement Map (N-Version Differential Testing):** Scheduled for **Phase 3** (next phase).
- **Outcome-Learning Thompson Sampling Router & Rate-Limit Failover:** Scheduled for **Phase 4**.
- **Grok Build, Meta Muse, OpenCode, and OpenClaw Gateway Adapters:** Scheduled for **Phase 5**.
- **Speculative Execution, Failure-to-Skill Compiler, Clean-Room Site-Study Mode, and 50-Run Load/Chaos Suites:** Scheduled for **Phase 6**.

---

## 4. Known Issues & Risks at Gate 2

1. **Critic Cost Multiplier (`2.26x` on Defect-Heavy Tasks, `1.27x` on Clean Tasks):** When a task has a real bug requiring Round 1 Critic + Author Revision 1 + Round 2 Critic, token cost increases from `$0.0147` to `$0.0388` (`2.64x`). When the implementation is already clean (even with a noisy critic whose false alarms are mechanically discarded in Round 1), cost increases by only `1.27x` (`$0.0147` $\rightarrow$ `$0.0187`) because we pair a higher-cost author (`claude_author`) with a lower-cost cross-family critic (`agy_critic`).
2. **Correlated Blind Spots Between 2 Models:** If both the Author family and the Critic family share the same blind spot on an ambiguous specification, a 1-on-1 critic will not write a failing test for it. This is the exact motivation for **Phase 3 (Disagreement Map / N-Version Differential Testing)**.

---

## 5. Decisions Needing Your Confirmation to Pass Gate 2

1. **Approve Phase 1 SOTA Hardening + Phase 2 Gate Report:** Confirm acceptance of the Phase 2 Evidence-Bound Cross-Family Critic pipeline and the seeded-bug benchmark results in [`bench/PHASE2_BENCHMARK_REPORT.md`](./bench/PHASE2_BENCHMARK_REPORT.md) (`8/8` seeded bugs caught vs. `0/8` baseline; `6/6` false alarms mechanically discarded).
2. **Proceed to Phase 3 (Disagreement Map — N-Version Differential Testing):** Confirm approval to begin **Phase 3**, where 3–4 model families independently implement the same behavior spec in isolated sandboxes, run against shared seeded property/fuzz inputs with canonicalized output comparison, and evaluate the **Phase 3 Kill Criterion** (*does it catch bugs the critic loop missed, at what cost multiple?*).
