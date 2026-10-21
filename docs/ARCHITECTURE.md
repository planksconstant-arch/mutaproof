# Conclave — System Architecture Specification (Phase 0)

Status: **PHASE 0 SPECIFICATION — Awaiting Approval at Gate 0.** (No feature code written).

Conclave is an open-source multi-agent coding orchestrator ("**the engineering team's brain**") built **on top of Paperclip** ("**the company control plane**"). It coordinates multiple coding agents (`Claude Code`, `OpenAI Codex`, `Google Antigravity CLI / Gemini`, `OpenCode`, `xAI Grok Build`, and `Meta Muse`, plus human messaging via `OpenClaw`) on a single task in parallel from inside any MCP-capable IDE.

Related documents:
- [PROVIDERS.md](./PROVIDERS.md): Paperclip extension audit, verified CLI/API flags, local inventory, and **Provider Terms Matrix**
- [ADAPTER_INTERFACE.md](./ADAPTER_INTERFACE.md): `ProviderAdapter` contract (`run_task`, `report_usage`, `report_limits`, `cancel`, `health`) & `@paperclipai/adapter-utils` bridge
- [THREAT_MODEL.md](./THREAT_MODEL.md): STRIDE threat model, sandbox architecture, OpenClaw untrusted channel defenses, and supply-chain security
- [RISKS.md](./RISKS.md): Risk register including existential risks and Phase 1 / Phase 3 Kill Criteria
- [adr/](./adr/): Architecture Decision Records (`ADR-0001` through `ADR-0015`)

---

## 1. Architectural Boundary: Paperclip vs. Conclave

Why build on top of Paperclip (`github.com/paperclipai/paperclip`) rather than recreating it?
- **Paperclip is the company control plane:** It already provides org charts, agent definitions, ticket/issue boards, per-agent spend caps, human approval gates, git worktree workspace management, and a mutable adapter registry (`@paperclipai/adapter-utils` + `POST /api/adapters`) with built-in adapters for `claude_local`, `codex_local`, `gemini_local`, `opencode_local`, and `openclaw`.
- **Where Paperclip stops (and why naive parallelism fails):** Paperclip dispatches agents on asynchronous heartbeats and tickets. If 3 agents edit coupled modules in parallel worktrees without a compiled interface contract, they produce 3 green branches that fail on merge. Furthermore, Paperclip has no cross-family adversarial test-writing critics, no N-version differential fuzzing, and no learned routing with causal blame attribution.
- **Conclave is the engineering brain layer:** Conclave plugs into Paperclip via `@paperclipai/adapter-utils` and Paperclip's REST API (`ctx.authToken`), adding the 8 core engineering capabilities below while exposing a single MCP interface (`stdio` and Streamable HTTP) to the developer's IDE.

```mermaid
flowchart TB
  subgraph Entry["Developer & Messaging Entry Points"]
    IDE["IDE Agent (Antigravity / VS Code / Claude Code)"]
    OCLAW["OpenClaw Messaging Channels (Slack / Discord / Telegram)"]
    UI["React Monitoring & Pre-Run Disclosure UI"]
  end

  IDE -- "MCP (stdio / Streamable HTTP)" --> MCP["Conclave MCP Server"]
  UI -- "HTTP + SSE (Local Token)" --> BRAIN

  subgraph Brain["Conclave Layer ('The Engineering Brain')"]
    MCP --> BRAIN["Conclave Run Orchestrator"]
    BRAIN --> PRE["Pre-Run Provider Disclosure & Exclusion Gate"]
    BRAIN --> PLAN["1. Compilable Contract-First Planner & DAG Serializer"]
    BRAIN --> TREE["2. Recursive Agent Tree (Root -> Squad Leads -> Workers, Depth <= 3)"]
    BRAIN --> VERIFY["3. Deterministic Gates + Cross-Family CEGAR Critic Loop"]
    BRAIN --> DMAP["4. Disagreement Map (N-Version Differential Testing + Property Fuzzing)"]
    BRAIN --> ROUTER["5. Causal-Blame Learned Router & Zero-Transcript Handoff"]
    BRAIN --> SPEC["6. Speculative Dual Execution"]
    BRAIN --> SKILL["7. Scoped Failure-to-Skill Compiler (SKILL.md)"]
    BRAIN --> STUDY["8. Clean-Room Site-Study Pipeline (Reference = Voter V0)"]
  end

  subgraph Paperclip["Paperclip Control Plane ('The Company')"]
    OCLAW -- "Webhook (/hooks)" --> PC_GW["Paperclip openclaw_gateway Adapter"]
    PC_GW --> PC_CORE["Paperclip Server (Org Chart, Tickets, Budgets, Approvals, Worktrees)"]
    BRAIN <== "REST API (ctx.authToken) + @paperclipai/adapter-utils" ==> PC_CORE
    PC_CORE --> REG["Paperclip Mutable Adapter Registry"]
  end

  subgraph Sandboxes["Hermetic Worker Sandboxes (Docker + Git Worktree + Port Range + Ephemeral DB)"]
    REG --> A_CLAUDE["claude_local (Claude Code --bare)"]
    REG --> A_CODEX["codex_local (codex exec --json)"]
    REG --> A_AGY["gemini_local (agy -p / Gemini API)"]
    REG --> A_OC["opencode_local (opencode serve)"]
    REG --> A_GROK["@conclave/adapter-grok (grok -p / ACP)"]
    REG --> A_MUSE["@conclave/adapter-muse (Meta api.meta.ai/v1)"]
  end
```

---

## 2. The 8 Core Differentiators (Detailed Design)

### 2.1 Compilable Contract-First Planner & Conflict-Free DAG ([ADR-0006](./adr/0006-contract-first-ownership.md))
Before any worker starts, the Root Planner emits a `contract/` directory committed to the run's base branch:
1. **Compilable Interface Stubs:** `api.openapi.yaml`, `schema.sql`, and TypeScript `.d.ts` / Zod interface stubs. Conclave runs `tsc --noEmit` on the contract stubs before any worker worktree is created—preventing semantic signature drift across parallel workers.
2. **Ownership & Resource Map (`ownership.yaml`):** Declares each task's `write_globs[]`, `read_only_globs[]`, and logical resources (`db_migrations`, `lockfile`).
3. **Automatic Conflict Serialization:** The DAG compiler inspects all task pairs $(T_i, T_j)$. If `write_globs(T_i) ∩ write_globs(T_j) ≠ ∅`, Conclave automatically inserts a topological dependency edge $(T_i \rightarrow T_j)$ so overlapping files are **never** modified concurrently.
4. **Single Owner Per Phase for Shared Configs:** Shared files (`package.json`, `pnpm-lock.yaml`, `tsconfig.json`, database schemas) are assigned to at most **one owner task per phase** and mounted read-only in all other worker sandboxes.

### 2.2 Recursive Agent Tree with Hard Limits ([ADR-0009](./adr/0009-hierarchical-budgeting.md))
- **Hierarchy:** `Root Planner (depth 1) -> Squad Leads (depth 2) -> Workers (depth 3)`.
- **Hard Ceilings:** Max depth `3` (configurable down only), max fan-out per node (default `4`), inherited budgets (`max_tokens`, `max_cost_usd`, `max_wall_clock_s`).
- **Two-Phase Budget Reservation:** Every child task reserves worst-case tokens/cost from its parent's remaining pool before launch and settles actual usage on completion. Hitting any limit halts the run cleanly (`cancel()` on active workers, worktree branches preserved)—never looping.
- **Vendor Sub-Agent Capping:** Adapters disable internal sub-agent spawning in vendor CLIs (`claude --disallowedTools "Agent,Task"`, `GROK_CONFIG maxSubagents: 0`) so 1 worker = 1 agent process.

### 2.3 Verification Pipeline: Deterministic Gates $\rightarrow$ Cross-Family CEGAR Critics ([ADR-0007](./adr/0007-evidence-bound-critics.md))
Verification executes in strict order:
1. **Stage 1 — Deterministic Gates (Hermetic Container, Zero API Keys):**
   - `ownership_diff_check` $\rightarrow$ `build` $\rightarrow$ `typecheck` $\rightarrow$ `lint` $\rightarrow$ `unit_tests` $\rightarrow$ `contract_tests`.
2. **Stage 2 — Evidence-Bound Cross-Family Critic (CEGAR Loop):**
   - Assigned to a **different `ModelFamily`** than the author (or user-selected critic models).
   - Receives **only** `git diff + contract/ + gate_report` (never the author's reasoning transcript).
   - Must output structured objections (`failing_test`, `repro_command`, or `counterexample`).
   - **Mechanical Gatekeeper:** Before the author agent sees any objection, Conclave executes the critic's test/repro inside a clean sandbox against the author's worktree. If the test passes on the candidate (false alarm) or fails to compile, the objection is **discarded silently** and penalized against the critic's precision score.
   - **Round Cap:** Maximum **2 critic rounds**, then escalate to the Squad Lead, then to the Human (via IDE or OpenClaw/Paperclip approval gate).

### 2.4 Disagreement Map: Property-Guided N-Version Differential Testing ([ADR-0013](./adr/0013-disagreement-map-differential-testing.md))
Opt-in per task for high-risk or ambiguous modules (`auth`, `billing`, `crypto`, `parsers`, `migrations`, `core_algorithms`) with comparable outputs (never UI aesthetics):

```mermaid
flowchart LR
  SPEC["Frozen Contract / Behavior Spec"] --> W1["Sandbox 1: Claude"]
  SPEC --> W2["Sandbox 2: Codex"]
  SPEC --> W3["Sandbox 3: Grok Build"]
  SPEC --> W4["Sandbox 4: Muse / Gemini"]
  SPEC --> GEN["Property & Boundary Input Generator (Fixed Seed)"]

  W1 & W2 & W3 & W4 --> HARNESS["Differential Execution Harness (TZ=UTC, Mocked RNG)"]
  GEN --> HARNESS
  HARNESS --> NORM["Output Canonicalizer (Sort Sets, Strip Timestamps, Float Epsilon)"]
  NORM --> MATRIX["N x M Divergence Matrix"]
  MATRIX -- "All Agree" --> AGREE["Accept + Label: EMPIRICAL_CONSENSUS_NOT_PROOF"]
  MATRIX -- "Outputs Diverge on Input x_i" --> TIE["Tiebreaker Agent / Human with (x_i, y_1..y_N) Evidence"]
```

- **Why It Works:** Cheaper models (`Grok Build`, `Meta Muse`) serve as low-cost independent voters alongside frontier models.
- **Honest Confidence Labeling:** Because models share training corpora and exhibit correlated errors, unanimous agreement is labeled `EMPIRICAL_CONSENSUS_NOT_PROOF`.
- **Phase 3 Kill Criterion:** Evaluated against the Phase 2 Critic Loop on the seeded-bug suite. If it multiplies cost without catching additional real bugs that the critic loop missed, it is shelved.

### 2.5 Causal-Blame Learned Router & Zero-Transcript Failover ([ADR-0015](./adr/0015-causal-blame-learned-router-and-handoff.md))
- **Cold-Start Priors (Overridable):** `Claude Code` = core logic, `Codex` = DB/infra, `Antigravity` = UI, `Grok Build` / `Muse` = differential voters & fast iteration.
- **Thompson Sampling with Causal Blame Attribution:** Tracks `(pass_rate, cost_usd, latency_ms)` per `(task_type, ast_complexity, family)`. Faults caused by broken planner contracts or environment outages are **not** blamed on the worker model.
- **Live Quota & Cooldown Awareness:** Reads rate-limit headers (`retry-after`, `x-ratelimit-remaining-*`) and `429` responses into `provider_state`.
- **Zero-Transcript Failover:** When a provider hits quota/cooldown or fails retries, failover occurs at the task boundary by passing a `< 1,000 token` **Semantic Handoff Packet** (`intent`, `decisions[]`, `remaining_work[]`, `git_diff`, `gate_stderr`)—never raw chat transcripts.

### 2.6 Speculative Execution
For tasks marked `hard` or `critical_path`, the scheduler launches **2 parallel attempts** using distinct model families or prompting strategies in separate sandboxes. The first attempt to pass deterministic gates + critic verification commits its branch and immediately calls `adapter.cancel()` on the sibling attempt.

### 2.7 Scoped, Self-Pruning Failure-to-Skill Compiler ([ADR-0014](./adr/0014-failure-to-skill-compiler.md))
Every escalated failure resolved by a Squad Lead or Human is distilled into a portable `<workspace>/.agents/skills/<slug>/SKILL.md` file with mandatory YAML frontmatter (`applies_to_globs`, `model_families`, `verification_rule`).
- Loaded natively by **OpenClaw**, **Grok Build**, **Claude Code**, and **Antigravity CLI**, and injected as scoped instructions for **Codex** and **OpenCode**.
- Tracks empirical ROI (`post_injection_failure_rate` vs. baseline) and auto-archives skills that do not reduce failures over $K=10$ runs.

### 2.8 Clean-Room Site-Study Mode with Reference-as-Oracle ([ADR-0011](./adr/0011-clean-room-site-study.md))
- **Stage 1 (Dirty-Room Observer):** Inspects a reference site or repository, verifies its SPDX license (`MIT`/`Apache-2.0` vs. copyleft/proprietary), records attribution in `ATTRIBUTION.md`, and produces a pure `behavior.spec.md`. A taint scanner blocks any copied code, CSS, copy, or assets.
- **Stage 2 (Clean-Room Implementer):** Implements the feature in a separate sandbox seeing **only** `behavior.spec.md`.
- **Reference-as-Oracle ($V_0$):** Where legally allowed by the reference license, the reference implementation is mounted as **Voter $V_0$** in the Disagreement Map so the clean-room implementation is tested against the reference on shared generated inputs.

---

## 3. Pre-Run Provider Disclosure & Security Architecture

Before any run begins (after contract generation), Conclave presents a **Pre-Run Provider Disclosure Manifest** in the IDE / UI / OpenClaw channel:
1. Lists every task in the DAG, the exact file globs (`ownership.yaml`) that will be read/written, the assigned `ProviderAdapter`, its `ModelFamily`, its `DataPolicyTier` (e.g., warning if Meta Muse Contributor tier or unpaid Gemini tier is configured), and estimated cost ceiling.
2. Allows the user to **exclude specific providers per project** (`.conclave/config.yaml -> excludedProviders: ["muse_api", ...]`). Excluded providers are physically blocked at the Router and Adapter Registry layers.

---

## 4. Data Model (Core Tables — SQLite Local / PostgreSQL Scale)

Conclave links its engineering tables to Paperclip's `company_id`, `agent_id`, and `issue_id` records:

| Table | Primary Fields | Purpose |
| :--- | :--- | :--- |
| `runs` | `id`, `paperclip_issue_id`, `repo_path`, `base_sha`, `status`, `budget_root_id`, `excluded_providers[]`, `config_snapshot` | Top-level orchestration run state machine |
| `contracts` | `id`, `run_id`, `version`, `commit_sha`, `openapi_spec`, `schema_sql`, `ownership_yaml`, `tsc_verified`, `approved_by` | Compilable contract-first artifacts |
| `tasks` | `id`, `run_id`, `parent_task_id`, `depth`, `type`, `write_globs[]`, `resources[]`, `deps[]`, `opt_in_disagreement_map`, `status` | Conflict-serialized DAG nodes |
| `attempts` | `id`, `task_id`, `speculative_group_id`, `adapter_key`, `model`, `worktree_branch`, `container_id`, `status`, `usage_json`, `cost_usd` | Individual sandboxed worker executions |
| `critic_objections` | `id`, `attempt_id`, `critic_adapter`, `critic_family`, `evidence_type`, `artifact_path`, `repro_cmd`, `harness_validated`, `round` | Mechanically validated CEGAR critic findings |
| `disagreement_maps` | `id`, `task_id`, `seed`, `voter_attempt_ids[]`, `oracle_ref`, `input_count`, `divergent_cases_json`, `confidence_label`, `resolution` | N-version differential testing results |
| `handoff_packets` | `id`, `task_id`, `from_attempt_id`, `to_attempt_id`, `intent`, `decisions_json`, `remaining_work_json`, `diff_sha`, `gate_stderr` | `<1KB` zero-transcript failover state |
| `compiled_skills` | `id`, `slug`, `path`, `applies_to_globs[]`, `source_run_id`, `times_injected`, `failures_prevented`, `active` | Failure-to-skill rules with ROI tracking |
| `provider_state` | `adapter_key`, `model`, `task_type`, `alpha_pass`, `beta_fail`, `ema_cost_usd`, `ema_latency_ms`, `cooldown_until`, `limits_json` | Contextual bandit posteriors & live rate limits |
| `budgets` | `id`, `run_id`, `parent_budget_id`, `max_tokens`, `max_cost_usd`, `max_wall_clock_s`, `reserved_usd`, `settled_usd` | Two-phase hierarchical budget ledger |
| `audit_events` | `seq`, `run_id`, `ts`, `actor`, `event_type`, `payload_redacted_json`, `prev_hash`, `hash` | Tamper-evident SHA-256 hash-chained event log |

---

## 5. Monorepo Package Layout (`pnpm` Workspaces on Node 24 LTS)

```text
conclave/
  packages/
    core/                   # Run state machine, DAG conflict serializer, budget ledger, hash-chained audit log
    paperclip-bridge/       # Paperclip REST client + @paperclipai/adapter-utils ServerAdapterModule wrapper
    adapters/               # Unified ProviderAdapter implementations + Grok Build, Meta Muse, OpenClaw, Claude, Codex, agy, OpenCode
    sandbox/                # Git worktree manager (hooks disabled), Docker container lifecycle, port allocator, secret scrubber
    gates/                  # Deterministic gate runner, CEGAR critic harness validator, Disagreement Map differential runner
    router/                 # Causal-blame Thompson sampling router, quota/cooldown tracker, zero-transcript handoff builder
    skills-compiler/        # Failure-to-Skill compiler, glob matcher, ROI pruner, OpenClaw/Grok/Claude skill sync
    site-study/             # Clean-room behavioral spec extractor, SPDX license checker, taint scanner, V0 oracle wrapper
    mcp-server/             # Official @modelcontextprotocol/sdk server (stdio + Streamable HTTP)
    daemon/                 # Local control plane daemon, SQLite/Postgres queue, OpenTelemetry exporter
    cli/                    # `conclave` CLI (one-command local install, doctor, run, replay, benchmark)
    ui/                     # React + Vite monitoring dashboard & Pre-Run Provider Disclosure UI
  bench/                    # Phase 1 (10 real tasks), Phase 2/3 (seeded-bug suite), Phase 6 (50-run load & chaos harness)
  docs/                     # Architecture, Provider Terms Matrix, Adapter Interface, Threat Model, Risks, ADRs
```

---

## 6. Phased Delivery Roadmap & Strict Gate / Kill Criteria

| Phase | Scope | Acceptance Gate & Kill Criterion |
| :--- | :--- | :--- |
| **Phase 0** | **Discovery & Architecture (No Feature Code):** Audit Paperclip extension points & provider docs; `ARCHITECTURE.md`, ADRs `0001`–`0015`, `THREAT_MODEL.md`, Provider Terms Matrix (`PROVIDERS.md`), Risk Register (`RISKS.md`). | **Gate 0 (Current):** User approves Phase 0 docs and confirms open decisions. |
| **Phase 1** | **Walking Skeleton:** Paperclip layer + Contract-First Planner + 2 Workers + sandboxed worktrees + deterministic gates + unified diff report. | **Gate 1:** Benchmark on **10 real tasks** against a single agent (time, cost, success rate). **KILL CRITERION:** If parallel does not beat single-agent on time or success without $> 1.5\times$ cost, stop and propose changes. |
| **Phase 2** | **Verification:** Evidence-bound CEGAR critics, cross-family review, 2-round cap, escalation. | **Gate 2:** On a seeded-bug set, report bugs caught vs. false alarms vs. deterministic-gates-only baseline. |
| **Phase 3** | **Disagreement Map:** N-version differential testing (3–4 families, shared generated inputs, fixed seeds, normalized outputs, tiebreaker). | **Gate 3:** Measure bugs caught that Phase 2 Critic Loop missed vs. cost multiple. **KILL CRITERION:** If it adds cost without catching additional real bugs, shelve it. |
| **Phase 4** | **Router & Failover:** Live quota/cooldown state, causal-blame outcome-learning router, simulated rate-limit failover with handoff packets. | **Gate 4:** Zero lost work in mid-run rate-limit failover tests. |
| **Phase 5** | **Adapters:** Grok Build (`grok -p` / ACP), Meta Muse (`api.meta.ai/v1` / Muse Code), OpenClaw channel flow, plus existing Paperclip adapters behind `ProviderAdapter`. | **Gate 5:** Every adapter passes the shared conformance suite (`cancel`, `timeout`, bad-output, sub-agent fan-out block, secret scrubbing). |
| **Phase 6** | **Scale & Hardening:** Recursive spawning with budgets, speculative execution, failure-to-skill compiler, site-study mode with SPDX license checks, load tests (50 concurrent runs), chaos tests, prompt-injection & secret-leak suites, sandbox escape tests. | **Gate 6:** 0 critical security findings; 0 sandbox escapes; cost caps hold under 50-run load and chaos faults. |
| **Phase 7** | **Production Readiness:** Quickstart & per-provider docs, privacy policy, SLOs, backup/restore, migrations, structured logs/dashboards/runbooks, signed CI/CD releases, SBOM, rollback plan, license & `SECURITY.md`, and **HUMAN-ONLY Pre-Release Checklist**. | **Gate 7:** User approves; HUMAN-ONLY items remain unchecked for human completion; staged rollout (closed beta $\rightarrow$ public beta). |
