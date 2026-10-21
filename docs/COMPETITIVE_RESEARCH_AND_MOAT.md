# Conclave — Deep Research: What No One Is Doing in Multi-Agent Coding & How We Beat Paperclip

Status: **Canonical Strategy & Technical Moat Specification (Included at Gate 0 Approval)**  
Related: [ARCHITECTURE.md](./ARCHITECTURE.md) · [ADR-0006](./adr/0006-contract-first-ownership.md) · [ADR-0007](./adr/0007-evidence-bound-critics.md) · [ADR-0012](./adr/0012-paperclip-extension-architecture.md) · [ADR-0013](./adr/0013-disagreement-map-differential-testing.md) · [ADR-0014](./adr/0014-failure-to-skill-compiler.md) · [ADR-0015](./adr/0015-causal-blame-learned-router-and-handoff.md)

---

## 1. Competitive Landscape: The 3 Camps and Where They Break in Production

Today, the multi-agent coding ecosystem is split into three camps. **All three fail on real-world, multi-file software engineering tasks:**

| Camp | Representative Tools | What They Actually Do | Why They Break on Real Engineering Tasks |
| :--- | :--- | :--- | :--- |
| **1. Control Planes & Session Managers** | **Paperclip** (`paperclipai/paperclip`), Claude Squad, `cmux`, Agy | Org charts, ticket boards, per-agent monthly/run spend caps, git worktrees, and spawning parallel CLI sessions on scheduled heartbeats. | **Blind parallelism.** If 3 agents touch coupled modules concurrently, they produce 3 green worktrees that fail with type mismatches or semantic conflicts when merged. |
| **2. Single-Vendor Agent Swarms** | **Claude Code Subagents / Agent Teams**, Cursor Background Agents, OpenAI Codex Cloud | Spawn $N$ sub-sessions of the *same* vendor model family to search or edit files in parallel. | **Correlated blind spots & vendor lock-in.** A Claude critic reviewing a Claude author shares the exact same pretraining biases. When a single vendor's 5-hour quota trips at 85% completion, the entire workflow stalls. |
| **3. Chat-Loop Frameworks** | CrewAI, AutoGen, MetaGPT, LangGraph role-play templates | Role-play agents ("Product Manager", "Architect", "QA") debating in natural-language chat loops. | **Prose theatre.** Critics hallucinate subjective nitpicks without executing code; authors apologize and introduce regressions; token costs explode in conversational loops. |

### The Core Insight: Paperclip ("The Company") vs. Conclave ("The Engineering Brain")
- **Paperclip is the company bureaucracy:** who reports to whom, ticket assignment, per-agent budget caps, approval gates, worktree lifecycle, and adapter plumbing.
- **Everything built purely at the control-plane level duplicates a funded, fast-moving open-source project.**
- **Conclave is the engineering team's brain built ON TOP of Paperclip:** how to decompose a coding task behind a compilable contract, execute it across uncorrelated model families in parallel without merge conflicts, and verify the result mechanically.

---

## 2. The 7 Technical Differentiators Nobody Else Combines

### Differentiator 1: Compilable Contract-First Locking (Beyond Prose Plans & File Locks)
- **What others do:** Either no upfront planning (assigning separate tickets to separate git worktrees in Paperclip) or prose markdown plans. Even file-level locking fails when Worker A alters an exported function signature in `src/auth/types.ts` while Worker B codes against the old assumption in `src/api/routes.ts`.
- **What no one is doing (Conclave's Upgrade — [ADR-0006](./adr/0006-contract-first-ownership.md)):**
  The root planner does not merely emit a JSON file-ownership map—it must write and commit **compilable interface stubs** (`.d.ts`, Zod schemas, `api.openapi.yaml`, `schema.sql`) and **contract tests** *before* any worker worktree is forked:
  1. **Phase 1A (Contract Commit & Typecheck):** The planner writes the shared interface files + `ownership.yaml` task DAG. Conclave runs deterministic typechecking (`tsc --noEmit`) on the contract stubs before any worker starts.
  2. **Phase 1B (Read-Only Contract Mount):** Worker worktrees branch from the verified contract commit. `contract/` and shared configuration files (`package.json`, `pnpm-lock.yaml`, `tsconfig.json`, database schemas) are mounted **read-only** in worker sandboxes unless that task is the single designated phase owner.
  3. **Automatic Topological Conflict Serialization:** Any two tasks with overlapping `write_globs` or shared mutable resources (DB migrations, lockfiles) automatically receive a dependency edge $(T_i \rightarrow T_j)$ in the DAG so they never run concurrently.

### Differentiator 2: Harness-Enforced CEGAR Critics (Zero-Prose-Nitpick Verification)
- **What others do:** "Reviewer agents" that read a git diff and emit markdown review comments. LLM prose review suffers from a high false-alarm rate (>50% subjective nitpicks) and regularly talks the author agent into breaking working code.
- **What no one is doing (Conclave's Upgrade — [ADR-0007](./adr/0007-evidence-bound-critics.md)):**
  We formalize code review as **CEGAR (Counterexample-Guided Abstraction Refinement)** across **different model families** (e.g., Claude authors $\rightarrow$ Codex or Grok critiques; Codex authors $\rightarrow$ Gemini or Claude critiques):
  1. **Zero Chain-of-Thought Bleed:** The critic receives **only** `contract/ + git diff + deterministic gate results`—never the author's reasoning transcript.
  2. **Executable Evidence Schema:** The critic has no prose-only objection channel. Every objection must attach a `failing_test` file, a deterministic `repro_command`, or a schema-violating `counterexample`.
  3. **Mechanical Gatekeeper Before Author Notification:** Before the author agent ever sees the critic's objection, **Conclave's sandbox harness runs the critic's test against the author's worktree**:
     - If the critic's test **passes** on the candidate (meaning the critic hallucinated a non-existent bug) or fails to compile, the harness **discards the objection silently** at zero author token cost and penalizes the critic's precision score.
     - Only verified failing reproductions enter the author's repair loop (strictly capped at 2 rounds $\rightarrow$ Squad Lead $\rightarrow$ Human).

### Differentiator 3: Property-Guided Disagreement Map (N-Version Differential Testing)
- **What others do:** Best-of-$N$ sampling (generating 4 candidate patches with the same model and asking an LLM judge to pick the winner). Judge LLMs are notoriously poor at spotting subtle off-by-one, state-machine, or boundary serialization bugs by reading code.
- **What no one is doing (Conclave's Upgrade — [ADR-0013](./adr/0013-disagreement-map-differential-testing.md)):**
  True **N-version programming across distinct model families** (`Claude`, `Codex`, `Grok Build`, `Meta Muse`, `Gemini`) paired with **automated property-based input generation**:
  1. **Independent Multi-Family Sandboxes ($N = 3\text{..}4$):** Each model family independently implements the exact same behavior spec in an isolated sandbox. Lower-cost models (`Grok Build`, `Meta Muse`) serve as high-leverage differential voters.
  2. **Shared Adversarial Input Generator:** A separate generator synthesizes $M$ boundary, fuzz, and property-based inputs (`fast-check` / schema boundary synthesis) with a fixed PRNG seed.
  3. **Determinism & Output Canonicalization:** The differential harness runs with `TZ=UTC`, mocked clocks/PRNG, and canonical output normalizers (sorting unordered sets, stripping ephemeral IDs/timestamps, applying float epsilon tolerances) to eliminate flaky false divergence.
  4. **Executable $N \times M$ Divergence Matrix & Honest Labeling:**
     - Where outputs diverge ($y_A(x_i) \neq y_B(x_i)$), the exact input $x_i$ and conflicting outputs are handed to a Tiebreaker Agent or Human as executable evidence.
     - Where all $N$ versions agree, confidence is explicitly labeled **`EMPIRICAL_CONSENSUS_NOT_PROOF`** because foundation models share pretraining corpora and can exhibit correlated errors.

### Differentiator 4: Delta-State Checkpointing & Zero-Transcript Failover
- **What others do:** When a CLI session hits a 429 rate limit, 5-hour quota wall, or context window limit at 80% completion, existing orchestrators either stall until quota resets or dump 100k+ tokens of raw conversation history into another model (polluting context and burning budget).
- **What no one is doing (Conclave's Upgrade — [ADR-0015](./adr/0015-causal-blame-learned-router-and-handoff.md)):**
  At every task boundary and retry checkpoint, Conclave constructs a compact (`< 1,000 tokens`) schema-validated **Semantic Handoff Packet**:
  - Frozen `contract_sha` and task specification
  - Current `git diff` against the base branch
  - Deterministic gate status (passing test count + exact `stderr` of failing tests)
  - Structured decision log (`intent`, `decisions[]`, `remaining_work[]`, `files_touched[]`)
  When Provider A hits a rate limit or exhausts its retry cap, Provider B resumes immediately from the existing git worktree + Handoff Packet—with **zero lost work and zero raw transcript transfer**.

### Differentiator 5: Causal-Blame Contextual Bandit Router (Stage-Attributed Learning)
- **What others do:** Hardcode static role assignments ("use Claude for backend, Gemini for frontend") or penalize a worker model whenever a task fails—even if the failure was caused by a broken planner contract or an environment outage.
- **What no one is doing (Conclave's Upgrade — [ADR-0015](./adr/0015-causal-blame-learned-router-and-handoff.md)):**
  A local **Thompson Sampling contextual bandit router** indexed by `(task_type, ast_complexity_bucket, language, adapter_key, model)` with **Causal Blame Attribution**:
  - If `tsc --noEmit` fails on the initial contract stubs $\rightarrow$ penalize the **Planner** model, not the Worker.
  - If a critic's test passes on the candidate (false alarm) $\rightarrow$ penalize the **Critic** model's precision posterior, not the Author.
  - If the Disagreement Map proves Model $A$ diverged from $N-1$ peers + oracle $\rightarrow$ penalize Model $A$ and reward the agreeing peers.
  - Incorporates live quota headers (`retry-after`, `x-ratelimit-remaining-*`) and per-project user provider exclusions.

### Differentiator 6: Scoped, Self-Pruning Failure-to-Skill Compiler
- **What others do:** Append every lesson to a monolithic `CLAUDE.md` or `AGENTS.md` file until context bloat causes agents to ignore instructions.
- **What no one is doing (Conclave's Upgrade — [ADR-0014](./adr/0014-failure-to-skill-compiler.md)):**
  Every escalated failure is distilled by the Squad Lead into a **glob-scoped, portable skill file** (`<workspace>/.agents/skills/<slug>/SKILL.md` and `<workspace>/skills/<slug>/SKILL.md`) with YAML frontmatter (`applies_to_globs`, `model_families`, `source_run_id`):
  - **Cross-Vendor Portability:** Loaded natively by OpenClaw, Grok Build, Claude Code, and Antigravity CLI, and injected only when a task's `ownership.yaml` globs match `applies_to_globs`.
  - **Empirical ROI Auto-Pruning:** Conclave tracks `(times_injected, post_injection_failure_rate)`. Any compiled skill that fails to reduce error rates over $K=10$ matching tasks is automatically archived so context stays high-signal.

### Differentiator 7: Clean-Room Site-Study with Reference-as-Oracle ($V_0$)
- **What others do:** Scrape DOM/CSS or copy source code from reference repositories, creating copyright/license contamination and shallow clones with broken logic.
- **What no one is doing (Conclave's Upgrade — [ADR-0011](./adr/0011-clean-room-site-study.md)):**
  A strict **Chinese-Wall / Clean-Room Pipeline** paired with differential testing:
  1. **Dirty-Room Analyst Agent:** Inspects public behavior, checks SPDX licenses (`MIT`/`Apache-2.0` vs. copyleft/proprietary), writes `ATTRIBUTION.md`, and emits a taint-scanned `behavior.spec.md` (zero copied code, CSS, copy, or assets).
  2. **Clean-Room Implementer Agent:** Implements the module seeing *only* `behavior.spec.md`.
  3. **Reference-as-Oracle ($V_0$) in the Disagreement Map:** Where legally permitted by the reference license, the reference implementation is wired into the Disagreement Map as **Ground-Truth Voter $V_0$**, testing the clean-room implementation against the reference on shared generated inputs until behavioral divergence reaches zero.
