# Conclave — Open-Source Multi-Agent Coding Orchestrator Built on Paperclip

[![Status: Phase 0 Gate Review](https://img.shields.io/badge/status-Phase%200%20Gate%20Review-orange)](./STATUS.md)
[![Runtime: Node 24 LTS](https://img.shields.io/badge/node-24.19.0%20LTS-blue)](./docs/adr/0003-typescript-monorepo.md)
[![Control Plane: Paperclip](https://img.shields.io/badge/built%20on-Paperclip-purple)](./docs/adr/0012-paperclip-extension-architecture.md)
[![MCP Spec](https://img.shields.io/badge/MCP-2026--07--28-green)](./docs/adr/0002-mcp-server-plus-headless-adapters.md)

> **Paperclip is the company** (org chart, tickets, budgets, approvals, worktrees). **Conclave is the engineering team's brain**—coordinating Claude Code, OpenAI Codex, Google Antigravity (`agy`), OpenCode, xAI Grok Build, Meta Muse, and OpenClaw in parallel from inside your IDE via MCP.

---

## Core Differentiators (Built as a Layer on Paperclip)

1. **Compilable Contract-First Planner ([ADR-0006](./docs/adr/0006-contract-first-ownership.md)):** Before any worker starts, the root planner commits compilable interface stubs (`.d.ts`, `api.openapi.yaml`, `schema.sql`), acceptance tests, and `ownership.yaml`. Tasks with overlapping file or resource ownership are **serialized automatically** in the DAG, and shared config files (`package.json`, lockfiles, schemas) have a single owner per phase.
2. **Recursive Agent Tree with Hard Limits ([ADR-0009](./docs/adr/0009-hierarchical-budgeting.md)):** `Root Planner -> Squad Leads -> Workers` (max depth 3, capped fan-out, two-phase inherited token/cost/wall-clock budgets, vendor sub-agent fan-out disabled). Hitting any limit halts the run cleanly—never loops.
3. **Deterministic Gates $\rightarrow$ Cross-Family CEGAR Critics ([ADR-0007](./docs/adr/0007-evidence-bound-critics.md)):** Every diff must pass deterministic gates (`build`, `types`, `lint`, `tests`) in a credential-free container, followed by a critic from a **different model family**. Critic objections are mechanically executed in a sandbox first and discarded unless backed by a reproducible `failing_test`, `repro_command`, or `counterexample` (max 2 rounds $\rightarrow$ Squad Lead $\rightarrow$ Human).
4. **Disagreement Map — N-Version Differential Testing ([ADR-0013](./docs/adr/0013-disagreement-map-differential-testing.md)):** For high-risk or ambiguous logic/API/transform modules, 3–4 model families independently implement the same behavior spec in isolated sandboxes and run against shared property-based inputs with fixed seeds and canonicalized outputs. Cheaper models (`Grok Build`, `Meta Muse`) act as extra voters. Divergences go to a tiebreaker/human with concrete counterexamples; unanimous agreement is labeled `EMPIRICAL_CONSENSUS_NOT_PROOF`.
5. **Causal-Blame Learned Router & Zero-Transcript Failover ([ADR-0015](./docs/adr/0015-causal-blame-learned-router-and-handoff.md)):** Thompson-sampling router learned from verified pass rate, cost, latency, and live quota/cooldowns without penalizing workers for planner/environment faults. Failover happens at task boundaries via `<1KB` structured handoff notes + git diffs, never raw chat transcripts.
6. **Speculative Parallel Execution:** Runs two distinct approaches in parallel on hard tasks, keeps the first to pass deterministic gates + critic checks, and cancels the sibling.
7. **Scoped, Self-Pruning Failure-to-Skill Compiler ([ADR-0014](./docs/adr/0014-failure-to-skill-compiler.md)):** Escalated failures are distilled by squad leads into glob-scoped, portable `SKILL.md` rules loaded across OpenClaw, Grok Build, Claude Code, Codex, and `agy`, with automatic pruning if a skill does not measurably reduce failure rates.
8. **Clean-Room Site-Study Mode ([ADR-0011](./docs/adr/0011-clean-room-site-study.md)):** Observer agent produces a taint-checked `behavior.spec.md` + SPDX license/attribution ledger (`ATTRIBUTION.md`); a separate clean-room agent implements from the spec only; the reference implementation serves as Ground-Truth Voter $V_0$ in the Disagreement Map where legally allowed.

---

## Phase 0 Documentation Index

- **[Master Build Prompt & Positioning Notes](./PROMPT.md)**
- **[Deep Research: What No One Is Doing & How We Beat Paperclip](./docs/COMPETITIVE_RESEARCH_AND_MOAT.md)**
- **[System Architecture Specification](./docs/ARCHITECTURE.md)**
- **[Provider Interfaces, Paperclip Audit & Terms Matrix](./docs/PROVIDERS.md)**
- **[Provider Adapter Contract (`run_task`, `report_usage`, `report_limits`, `cancel`, `health`)](./docs/ADAPTER_INTERFACE.md)**
- **[STRIDE Threat Model & Security Invariants](./docs/THREAT_MODEL.md)**
- **[Risk Register & Kill Criteria](./docs/RISKS.md)**
- **[Project Status & Gate 0 Checklist](./STATUS.md)**
- **[Architecture Decision Records (`docs/adr/`)](./docs/adr/):**
  - [ADR-0001: Local-First BYOC Architecture](./docs/adr/0001-local-first-byo-credentials.md)
  - [ADR-0002: MCP Server & Headless Agent Adapters](./docs/adr/0002-mcp-server-plus-headless-adapters.md)
  - [ADR-0003: TypeScript Monorepo with Node 24 & pnpm](./docs/adr/0003-typescript-monorepo.md)
  - [ADR-0004: Dual Storage (SQLite Local / PostgreSQL Scale)](./docs/adr/0004-postgres-queue-sqlite-local.md)
  - [ADR-0005: Hermetic Sandboxing & Host `agy` Policy](./docs/adr/0005-sandboxing.md)
  - [ADR-0006: Compilable Contract-First Planning & Conflict Serialization](./docs/adr/0006-contract-first-ownership.md)
  - [ADR-0007: CEGAR Evidence-Bound Cross-Family Critics](./docs/adr/0007-evidence-bound-critics.md)
  - [ADR-0008: Hash-Chained Event-Sourced Audit Log](./docs/adr/0008-event-sourced-audit-log.md)
  - [ADR-0009: Two-Phase Hierarchical Budgeting & Hard Limits](./docs/adr/0009-hierarchical-budgeting.md)
  - [ADR-0010: Adapter Version Pinning & Conformance Suite](./docs/adr/0010-adapter-version-pinning.md)
  - [ADR-0011: Clean-Room Site-Study Mode with Reference-as-Oracle ($V_0$)](./docs/adr/0011-clean-room-site-study.md)
  - [ADR-0012: Building Conclave on Top of Paperclip](./docs/adr/0012-paperclip-extension-architecture.md)
  - [ADR-0013: Disagreement Map (N-Version Differential Testing)](./docs/adr/0013-disagreement-map-differential-testing.md)
  - [ADR-0014: Scoped, Self-Pruning Failure-to-Skill Compiler](./docs/adr/0014-failure-to-skill-compiler.md)
  - [ADR-0015: Causal-Blame Learned Router & Zero-Transcript Failover](./docs/adr/0015-causal-blame-learned-router-and-handoff.md)

---

## Phased Roadmap & Gates

| Phase | Milestone | Gate / Kill Criterion |
| :--- | :--- | :--- |
| **Phase 0** | **Discovery & Architecture (No Code)** | **Gate 0 (Current): User approves architecture, terms matrix, threat model, and risk register.** |
| **Phase 1** | Walking Skeleton (Paperclip layer + Planner + 2 Workers + Worktrees + Gates + Diff Report) | **Gate 1:** 10 real tasks benchmarked vs. single agent. **KILL CRITERION:** Must beat single-agent on time or success at $\le 1.5\times$ cost. |
| **Phase 2** | Verification (Evidence-bound cross-family critics, 2-round cap) | **Gate 2:** Seeded-bug benchmark (bugs caught vs. false alarms vs. gates-only baseline). |
| **Phase 3** | Disagreement Map (N-version differential testing) | **Gate 3:** Bugs caught beyond Phase 2 Critic Loop vs. cost multiple. **KILL CRITERION:** Shelve if no additional bugs caught. |
| **Phase 4** | Router & Failover (Quota/cooldown state, causal-blame router, rate-limit failover) | **Gate 4:** Zero lost work across simulated mid-run rate-limit failovers. |
| **Phase 5** | Adapters (Grok Build, Meta Muse, OpenClaw channel flow + Paperclip adapters) | **Gate 5:** All adapters pass shared conformance suite (`cancel`, `timeout`, bad output, fan-out block). |
| **Phase 6** | Scale & Hardening (Recursive tree, speculative exec, failure-to-skill, site-study, 50-run load & chaos, security suites) | **Gate 6:** 0 critical findings, 0 sandbox escapes, cost caps hold under 50-run load. |
| **Phase 7** | Production Readiness (Docs, SLOs, migrations, observability, signed CI/CD, SBOM, HUMAN-ONLY checklist) | **Gate 7:** User approval $\rightarrow$ Closed Beta $\rightarrow$ Public Beta. |
