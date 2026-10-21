# Conclave — Open-Source Multi-Agent Coding Orchestrator

[![Status: Phase 0 Review Gate](https://img.shields.io/badge/status-Phase%200%20Review%20Gate-orange)](#)
[![TypeScript 5.x](https://img.shields.io/badge/typescript-Node%2024%20LTS-blue)](#)
[![MCP Spec](https://img.shields.io/badge/MCP-2026--07--28-green)](#)

> Conclave coordinates multiple frontier coding agents (OpenAI Codex, Google Antigravity CLI `agy`, OpenCode, and Anthropic Claude Code) on a single task in parallel from inside any MCP-capable IDE.

---

## Key Highlights

- **Contract-First DAG Execution:** The root planner commits OpenAPI schemas, database migration blueprints, and strict file ownership rules (`ownership.yaml`) before any worker writes code.
- **Evidence-Bound Cross-Family Critics:** Reviews are assigned to a different model family than the author (e.g. Gemini criticizes Codex; Codex criticizes Gemini). Objections are discarded unless backed by concrete, mechanically verifiable artifacts (`failing_test`, `repro_command`).
- **Hermetic Sandboxing:** Every task attempt runs in an isolated git worktree with disabled git hooks and containerized network-isolated environments.
- **Hierarchical Budgets:** Mathematical ceilings on depth (≤3), fanout (≤4), critic rounds (≤2), and monetary cost prevent infinite loops and runaway spend.
- **Tamper-Evident Auditability:** Hash-chained append-only event stream records every prompt, diff, test result, and approval for deterministic replay.

---

## Architecture Overview

```mermaid
flowchart LR
  subgraph IDE["IDE Environment (Antigravity / VS Code / Claude Code)"]
    Developer[Developer] --> IDEAgent[IDE Agent]
  end

  IDEAgent -- "MCP (stdio / HTTP)" --> ConclaveMCP[Conclave MCP Server]

  subgraph ConclaveDaemon["Conclave Control Plane (Local Daemon)"]
    ConclaveMCP --> RunEngine[Run Orchestrator]
    RunEngine --> Planner[Contract Planner]
    RunEngine --> Scheduler[DAG Scheduler]
    RunEngine --> Router[Outcome-Learning Router]
    RunEngine --> Gates[Deterministic Gates & Critic Engine]
    RunEngine --> BudgetLedger[(Budget Ledger)]
    RunEngine --> AuditStream[(Hash-Chained Audit Stream)]
  end

  subgraph SandboxedWorkers["Sandboxed Worker Attempt Pool"]
    Scheduler --> Worker1["Worker 1: Git Worktree + Codex"]
    Scheduler --> Worker2["Worker 2: Git Worktree + agy"]
    Scheduler --> Worker3["Worker 3: Git Worktree + OpenCode"]
  end
```

---

## Documentation

- **[Master Build Prompt](./PROMPT.md):** Canonical prompt driving the phased implementation.
- **[System Architecture](./docs/ARCHITECTURE.md):** Deep-dive architecture specification, data models, state machines, and lifecycle diagrams.
- **[Provider Interfaces](./docs/PROVIDERS.md):** Verified official documentation and local environment inventory for Codex, Antigravity CLI, OpenCode, and Gemini.
- **[Adapter Interface Specification](./docs/ADAPTER_INTERFACE.md):** Standardized TypeScript contracts for `run_task`, `report_usage`, `report_limits`, and `cancel`.
- **[STRIDE Threat Model](./docs/THREAT_MODEL.md):** Comprehensive analysis of attack vectors, trust boundaries, and security mitigations.
- **[Risks & Unknowns](./docs/RISKS.md):** Critical evaluation of Amdahl's law, interface churn, and technical risks.
- **[Architecture Decision Records](./docs/adr/):**
  - [ADR-0001: Local-First BYOC](./docs/adr/0001-local-first-byo-credentials.md)
  - [ADR-0002: MCP Server & Headless Adapters](./docs/adr/0002-mcp-server-plus-headless-adapters.md)
  - [ADR-0003: TypeScript Monorepo & pnpm](./docs/adr/0003-typescript-monorepo.md)
  - [ADR-0004: SQLite Local & PostgreSQL Scale](./docs/adr/0004-postgres-queue-sqlite-local.md)
  - [ADR-0005: Sandboxing Strategy](./docs/adr/0005-sandboxing.md)
  - [ADR-0006: Contract-First Planning](./docs/adr/0006-contract-first-ownership.md)
  - [ADR-0007: Evidence-Bound Critics](./docs/adr/0007-evidence-bound-critics.md)
  - [ADR-0008: Event-Sourced Audit Log](./docs/adr/0008-event-sourced-audit-log.md)
  - [ADR-0009: Hierarchical Budgeting](./docs/adr/0009-hierarchical-budgeting.md)
  - [ADR-0010: Adapter Version Pinning](./docs/adr/0010-adapter-version-pinning.md)
  - [ADR-0011: Clean-Room Site Study](./docs/adr/0011-clean-room-site-study.md)
- **[Project Status & Gate Checklist](./STATUS.md):** Current progress and decisions pending approval.

---

## Phased Roadmap

| Phase | Description | Acceptance Gate |
|---|---|---|
| **Phase 0** | **Architecture & Specifications (No Code)** | **Documentation Approval (Current Gate)** |
| Phase 1 | Walking Skeleton (Planner + 2 Workers, Worktrees, Gates, Unified Diff) | Benchmark 5 Real Tasks (≥25% speedup on ≥3 tasks) |
| Phase 2 | Evidence-Bound Critics (Cross-family verification, 2-round cap) | Seeded-bug test suite precision (≥70%) and recall (≥50%) |
| Phase 3 | Outcome-Learning Router (Quota state, task-boundary failover) | Mid-run simulated rate-limit recovery with 0 lost work |
| Phase 4 | Scale & Safety (Recursive spawning, 50 concurrent runs, security suite) | 50 concurrent runs stable; 0 sandbox escapes |
| Phase 5 | Integrations & Site Study (Paperclip/OpenClaw, Clean-room pipeline) | Feature conformance tests |
| Phase 6 | Public Production Release (CLI, one-command install, CI, benchmarks) | Production release checklist |
