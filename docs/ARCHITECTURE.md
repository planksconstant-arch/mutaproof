# Conclave — Architecture (Phase 0 draft)

Status: **DRAFT — awaiting approval at Phase 0 gate.** No code exists yet.

Conclave coordinates several coding agents (Codex, Antigravity CLI, OpenCode, and later
Claude Code and others) on one task in parallel. It starts from a contract, works in isolated
sandboxes, and uses cross-family critics whose objections must carry executable evidence.

Related documents:
- [PROVIDERS.md](./PROVIDERS.md): verified interfaces for each agent, with sources
- [ADAPTER_INTERFACE.md](./ADAPTER_INTERFACE.md): the provider-adapter contract
- [THREAT_MODEL.md](./THREAT_MODEL.md)
- [RISKS.md](./RISKS.md): risks and unknowns, including ones that threaten the whole idea
- [adr/](./adr/): one ADR per major decision

---

## 1. Goals and non-goals

### Goals
1. Run one user task across several agents in parallel, with no lost or conflicting work.
2. Catch defects before merge using deterministic gates plus a critic from a different model family.
3. Make every agent action auditable and replayable.
4. Enforce hard limits on depth, fan-out, tokens, cost, wall-clock time, and critic rounds.
5. Work from inside any MCP-capable IDE, with Antigravity as the first target.
6. Install locally with one command, and scale out to queue-based workers.

### Non-goals (for now)
- A hosted, multi-tenant SaaS that proxies users' consumer subscriptions. See [ADR-0001](./adr/0001-local-first-byo-credentials.md).
- Replacing the agents' own harnesses. Conclave orchestrates them; it does not re-implement them.
- Autonomous deploys. Deploys always require human approval.

### Proposed measurable targets (EDIT THESE — they are placeholders for you to confirm)

| Target | Proposed value | Phase measured |
|---|---|---|
| Parallel run beats the best single agent on wall-clock time | ≥ 25% faster on ≥ 3 of 5 benchmark tasks | 1 |
| Parallel run's success rate vs. single agent | No worse than −1 task out of 5 | 1 |
| Critic precision (valid objections / all objections) | ≥ 70% on the seeded-bug set | 2 |
| Critic recall (seeded bugs caught) | ≥ 50% | 2 |
| Mid-run rate limit recovery with no lost work | 100% of simulated cases | 3 |
| Concurrent runs, stable | 50 | 4 |
| Cost-cap overrun | 0 runs exceed cap by > 1 task's max cost | 4 |
| Sandbox escapes in security suite | 0 | 4 |

---

## 2. System overview

```mermaid
flowchart LR
  subgraph IDE["IDE (Antigravity, VS Code, Claude Code ...)"]
    U[User] --> IA[IDE agent]
  end
  IA -- "MCP (stdio / Streamable HTTP)" --> MCPS[Conclave MCP server]
  UI[Run monitor - React] -- "HTTP + SSE" --> API

  subgraph CP["Conclave control plane (local daemon)"]
    MCPS --> API[Run API]
    API --> ORCH[Orchestrator]
    ORCH --> PLAN[Planner]
    ORCH --> SCHED[DAG scheduler]
    ORCH --> GATE[Gate runner]
    ORCH --> CRIT[Critic loop]
    ORCH --> INTEG[Integrator]
    SCHED --> ROUTER[Router]
    ROUTER --> PSTATE[(Provider state: quota, cooldown, outcomes)]
    ORCH --> BUD[Budget ledger]
    ORCH --> AUDIT[(Append-only event log)]
    SCHED --> Q[(Job queue)]
  end

  subgraph WK["Workers (one per attempt)"]
    Q --> W1[Worker: worktree + container]
    W1 --> AD{Provider adapter}
    AD --> CX[codex exec --json]
    AD --> AG[agy -p --output-format stream-json]
    AD --> OC[opencode serve HTTP API]
    AD --> GM[Gemini API direct]
  end
```

### Main design choice
**Conclave is an MCP server that the IDE calls into. It does not control the IDE.**
The IDE agent uses Conclave tools such as `conclave.run_task`, `conclave.status`,
`conclave.approve`, and `conclave.diff`. Conclave drives worker agents through their official
headless interfaces (CLI print modes or HTTP servers), not through MCP. This is the only
setup that works across IDEs without relying on undocumented hooks. See [ADR-0002](./adr/0002-mcp-server-plus-headless-adapters.md).

Workers can also be given a small worker-side Conclave MCP server with tools such as
`report_progress`, `ask_contract_question`, and `read_contract`. That lets them coordinate
without sharing a chat context.

---

## 3. Components

| Component | Responsibility | Notes |
|---|---|---|
| **MCP server** | Exposes Conclave to IDE agents | Uses the official TS SDK against MCP spec `2026-07-28`. Binds to localhost and requires a per-install token for HTTP transport |
| **Run API** | HTTP + SSE for the monitor UI and CLI | Same auth as MCP |
| **Orchestrator** | Owns the run state machine (§4) | Single-writer per run, enforced with a DB row lock |
| **Planner** | Writes the **contract** and the **task DAG** | Uses the strongest configured model. Its output is schema-validated |
| **DAG scheduler** | Releases tasks whose dependencies are met; enforces fan-out and depth | Puts jobs on the queue |
| **Router** | Picks provider and model per task | Defaults → eligibility filter → score (§6) |
| **Worker** | Runs one attempt in one sandbox | Stateless; pulls from the queue |
| **Provider adapter** | Normalizes one agent's interface | See [ADAPTER_INTERFACE.md](./ADAPTER_INTERFACE.md) |
| **Gate runner** | Build, typecheck, lint, test, plus contract checks | Deterministic; runs inside the sandbox |
| **Critic loop** | Gets evidence-bound objections and **checks them mechanically** | §5 |
| **Integrator** | Merges attempt branches in DAG order and re-runs gates on the merged tree | Conflicts become new tasks or get escalated |
| **Budget ledger** | Hierarchical budgets; reserves before spending, settles after | §7 |
| **Event log** | Append-only, hash-chained, replayable | [ADR-0008](./adr/0008-event-sourced-audit-log.md) |
| **Approvals** | Human gates for deploys, secrets, over-budget spend, and out-of-sandbox actions | Approvals come only from authenticated UI or IDE calls, never from agent text |

---

## 4. Run lifecycle

```mermaid
stateDiagram-v2
  [*] --> Intake
  Intake --> Contracting: task + repo + config validated
  Contracting --> ContractReview: contract + DAG written
  ContractReview --> Scheduling: approved (human or auto-policy)
  ContractReview --> Contracting: changes requested
  Scheduling --> Executing
  Executing --> Gating: attempt produced a diff
  Gating --> Executing: gate failed, retry within budget
  Gating --> Critiquing: gates passed
  Critiquing --> Executing: valid objection, round < 2
  Critiquing --> Escalated: round cap hit or dispute
  Critiquing --> Accepted: no valid objections
  Escalated --> Executing: lead or human decision
  Accepted --> Integrating: all DAG nodes accepted
  Integrating --> Executing: merge conflict or integrated gates fail
  Integrating --> Done: integrated gates pass
  Executing --> Halted: any hard limit hit
  Halted --> [*]
  Done --> [*]
```

### 4.1 Contract-first
Before any worker starts, the planner writes `contract/` into the run's base branch:
- `api.openapi.yaml` (or a typed interface file for non-HTTP boundaries)
- `schema.sql` / migration plan for the data model
- `ownership.yaml`: which DAG node may write which paths (globs), plus a shared read-only list
- `acceptance/`: acceptance tests that encode the user's intent, which become gates
- `decisions.md`: assumptions the planner made, flagged for review

Workers get the contract read-only. Writes outside their ownership globs fail the attempt
(enforced by checking the diff, not by trusting the agent). See [ADR-0006](./adr/0006-contract-first-ownership.md).

### 4.2 Spawning (recursive, bounded)
- Planner → squad leads → workers. **Max depth 3**, configurable down only.
- Each spawn reserves budget from its parent. A child can never hold more than its parent has left.
- Fan-out cap per node (default 4) and a global concurrency cap per provider, taken from the provider's limits.
- Sub-agents are only for **independent** work: separate modules or separate test suites.
  The planner may not split work just to help a weaker model.
  That case is handled by routing (§6) or stronger verification (§5).

### 4.3 Handoff notes
At every task boundary (completion, failover, escalation) the worker writes a schema-validated
handoff note: `intent`, `decisions[]`, `remaining_work[]`, `known_issues[]`, `files_touched[]`.
Failover passes the note and the current diff to the next provider. Raw chat transcripts are
never passed between providers.

---

## 5. Verification: gates, then evidence-bound critics

### 5.1 Deterministic gates (always first)
Build → typecheck → lint → unit tests → contract tests (OpenAPI conformance, schema migration
dry run) → acceptance tests. Gate commands come from repo config, not from agent output.

### 5.2 Critic protocol
The critic must be from a **different model family** than the author. With the providers you
have today, that means OpenAI (Codex) ↔ Google (Antigravity / Gemini). OpenCode can run either
family. It returns objections in a fixed schema:

```json
{
  "objections": [{
    "id": "obj-1",
    "contract_clause": "api.openapi.yaml#/paths/~1orders/post/responses/409",
    "claim": "Duplicate order id returns 500 instead of 409",
    "evidence": {
      "type": "failing_test | repro_command | counterexample | visual_diff | static_finding",
      "artifact_path": "critic/obj-1.test.ts",
      "command": "pnpm vitest run critic/obj-1.test.ts"
    },
    "severity": "blocker | major | minor"
  }]
}
```

### 5.3 Mechanical validation (the key rule)
The orchestrator **runs** each objection's evidence against the author's candidate in a fresh sandbox:

| Evidence type | Valid only if |
|---|---|
| `failing_test` | The test compiles, fails on the candidate, and cites a contract clause or acceptance criterion |
| `repro_command` | The command exits non-zero or prints the claimed error, reproducibly (2 of 2 runs) |
| `counterexample` | The input violates a typed or schema invariant in the contract when run through a generated harness |
| `visual_diff` | A Playwright screenshot of the candidate differs from the contract mock above a threshold, or axe reports a violation of the configured level |
| `static_finding` | A configured analyzer (Semgrep, tsc strict, eslint rule) reports it. **Critic opinion alone is never valid** |

Invalid objections are discarded and counted against the critic's precision score, which
feeds the router. The critic is told to be skeptical, but it gets no credit for volume.

### 5.4 Disputes and caps
- The author may rebut an objection only by citing a contract clause. Then the planner rules
  on the clause, or the user does if `decisions.md` marks it ambiguous.
- Max **2** critic rounds per task. After that: escalate to the squad lead, then to the human.
- Critic count scales with risk. One critic by default; two (different families where
  possible) for paths tagged `security`, `schema`, `migration`, or `auth` in `ownership.yaml`.
- Users choose which providers may act as critics and which supply context. Every critic
  receives the same base input: **diff + contract + gate results**. Extra context is additive
  and recorded in the audit log.

---

## 6. Routing

1. **Defaults** from config. For your current providers:
   - Core logic and DB/infra → Codex (OpenAI)
   - UI → Antigravity CLI (Gemini 4 Argon, if your plan includes it)
   - Critic → whichever family did not author the change
   - OpenCode → flexible harness. Used for overflow, failover, or as a second harness for a family
2. **Eligibility filter**: configured, passes health check, not in cooldown, has budget, and
   concurrency is below the provider's reported limit.
3. **Score** (Phase 3): `score = pass_rate[task_type, provider] − λ_cost·cost − λ_lat·latency`,
   using Thompson sampling over pass-rate posteriors so new providers still get tried.
   Pass rate means "accepted without escalation", measured by Conclave and never self-reported.
4. **Failover** only at task boundaries, with a handoff note. No mid-turn provider switching.
5. Quotas, limits, and cooldowns come from what each adapter can observe plus user config.
   **No hardcoded limits.** See [PROVIDERS.md](./PROVIDERS.md).

---

## 7. Budgets and hard limits

Every run has a budget tree with `tokens`, `cost_usd`, `wall_clock_s`, `attempts`,
`critic_rounds`, `depth`, and `fanout`. Before an attempt starts, the scheduler **reserves**
that attempt's worst-case estimate. After it finishes, it **settles** the actual usage.
If a reservation fails, the run is halted, and the run never loops.

Cost is computed from provider-reported tokens times a **user-editable price table**.
Prices are config, not code, because they change.

Hitting any limit → state `Halted`, all workers get `cancel()`, sandboxes are torn down,
partial diffs are kept on their branches, and the user gets a report.

---

## 8. Sandboxing

Each attempt gets:
- Its own **git worktree** on branch `conclave/<run>/<task>/<attempt>`, with
  `core.hooksPath` set to an empty directory so repo hooks never run.
- Its own **container** (Docker): CPU/mem/pids limits, read-only root FS, writable worktree
  mount, `contract/` mounted read-only, **default-deny egress** with a per-provider
  allowlist (model API host plus the configured package registry mirror).
- Its own **port range** and an **ephemeral database** (a Postgres container or SQLite file) when the contract needs one.
- Secrets injected as env vars **only into the adapter process for that invocation**.
  They are never written to the worktree, never logged, and the event log redacts them by pattern and by known values.

**Exception that needs your decision:** the Antigravity CLI authenticates with cached
interactive credentials ([PROVIDERS.md](./PROVIDERS.md)). Running it in a container
means copying those credentials into the container, which is a secret-exposure risk and
may raise terms-of-service questions. Proposed: in local mode, `agy` runs **on the host**
inside the attempt's worktree, using `--sandbox` plus scoped `permissions.allow` rules,
and **never** `--dangerously-skip-permissions`. Gates and critic evidence still run in
containers. This gives weaker isolation for that one agent. See [ADR-0005](./adr/0005-sandboxing.md).

---

## 9. Data model (core tables)

| Table | Key fields |
|---|---|
| `runs` | id, repo, base_sha, status, budget_root_id, config_snapshot |
| `contracts` | run_id, version, sha, approved_by, approved_at |
| `tasks` | id, run_id, parent_id, depth, type (`code`, `db`, `ui`, `test`, ...), ownership_globs, deps[], status |
| `attempts` | id, task_id, provider, model, branch, sandbox_id, status, usage, cost, started/ended |
| `objections` | id, attempt_id, critic_provider, evidence_type, artifact, validated (bool), reason |
| `handoffs` | attempt_id, note (jsonb) |
| `budgets` | id, parent_id, limits (jsonb), reserved, spent |
| `provider_state` | provider, model, cooldown_until, observed_limits, health, outcome_stats |
| `approvals` | id, run_id, kind, requested_by, decided_by, decision, at |
| `events` | seq, run_id, ts, actor, type, payload (redacted), prev_hash, hash |

---

## 10. Technology choices (summary; see ADRs)

| Area | Choice | ADR |
|---|---|---|
| Language/runtime | TypeScript, Node 24 LTS, pnpm workspaces (through corepack) | [0003](./adr/0003-typescript-monorepo.md) |
| MCP | Official `@modelcontextprotocol/sdk`, spec `2026-07-28` | [0002](./adr/0002-mcp-server-plus-headless-adapters.md) |
| Storage | Postgres (server mode), SQLite (local mode), through one repository layer | [0004](./adr/0004-postgres-queue-sqlite-local.md) |
| Queue | Postgres `FOR UPDATE SKIP LOCKED` (no Redis at first) | [0004](./adr/0004-postgres-queue-sqlite-local.md) |
| Sandbox | git worktree + Docker | [0005](./adr/0005-sandboxing.md) |
| Telemetry | OpenTelemetry traces (run → task → attempt → adapter call) | — |
| UI | React + Vite monitor (read-mostly) | — |

---

## 11. Package layout (planned for Phase 1)

```
conclave/
  packages/
    core/          # domain types, state machine, budget ledger, event log
    adapters/      # codex, agy, opencode, gemini-api (+ conformance test kit)
    sandbox/       # worktree + docker lifecycle
    gates/         # gate runner, evidence validators
    mcp-server/    # IDE-facing MCP server
    daemon/        # control plane process, queue, API
    cli/           # `conclave` command
    ui/            # React monitor (Phase 4+)
  bench/           # benchmark harness + seeded-bug set
  docs/
```

---

## 12. Phase plan (from the build prompt, with gates)

| Phase | Deliverable | Gate |
|---|---|---|
| 0 | These docs | You approve |
| 1 | Walking skeleton: planner + 2 workers, contract-first, worktrees, gates, diff report | 5 real benchmark tasks: parallel vs. single agent, reported honestly |
| 2 | Evidence-bound critics, 2-round cap, escalation | Precision/recall on the seeded-bug set |
| 3 | Router, quota/cooldown, task-boundary failover | Simulated rate limits recover without lost work |
| 4 | Recursive spawning, speculative attempts, scale, security suite | 50 concurrent runs; caps enforced; 0 escapes |
| 5 | Paperclip/OpenClaw adapters, more providers, clean-room site study | Per-feature acceptance tests |
| 6 | Release: docs, install, CI, benchmark harness, license | Public release checklist |

---

## 13. Decisions I need from you at this gate

1. **Targets** in §1: accept, or change the numbers.
2. **Antigravity host-run exception** (§8 / ADR-0005): accept weaker isolation for `agy`, or use the Gemini API (API key, containerized) instead of `agy` for workers.
3. **Benchmark repo** for Phase 1: point me at a real repo of yours, or I'll propose an open-source one.
4. **Install missing CLIs**: `codex` and `opencode` are not on PATH on this machine (see [STATUS.md](../STATUS.md)).
5. **License** for Conclave itself (proposed: Apache-2.0). This can wait until Phase 6.
