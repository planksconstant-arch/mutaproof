# Conclave — Project Status

Last Updated: 2026-10-21 (Phase 0 Review Gate)

---

## 1. Current Phase: Phase 0 (Architecture & Specification)
**Gate Status:** Ready for User Review & Approval.  
**Code Status:** No implementation code written (Strict Phase 0 non-code rule adhered to).

---

## 2. Done (Phase 0 Deliverables)
- [x] **Master Prompt Recorded:** Saved canonical build prompt in [`PROMPT.md`](./PROMPT.md).
- [x] **Architecture Specification:** Complete system architecture documented in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md), including system diagrams, lifecycle states, data models, and gate protocols.
- [x] **Provider Interface Verification:** Documented verified official CLI/API interfaces with canonical URLs and local inventory in [`docs/PROVIDERS.md`](./docs/PROVIDERS.md).
- [x] **Adapter Interface Contract:** Formalized TypeScript interfaces for `run_task`, `report_usage`, `report_limits`, and `cancel` in [`docs/ADAPTER_INTERFACE.md`](./docs/ADAPTER_INTERFACE.md).
- [x] **STRIDE Threat Model:** Security boundaries, attack vectors (prompt injection, secret leakage, git hooks, denial of wallet), and defenses documented in [`docs/THREAT_MODEL.md`](./docs/THREAT_MODEL.md).
- [x] **Risks & Unknowns Matrix:** Detailed review of existential risks (Amdahl's law, CLI churn) and technical unknowns in [`docs/RISKS.md`](./docs/RISKS.md).
- [x] **Architecture Decision Records (ADRs):** Authored 11 comprehensive ADRs in [`docs/adr/`](./docs/adr/):
  - `ADR-0001`: Local-First Architecture and BYOC
  - `ADR-0002`: Conclave as an MCP Server with Headless Agent Adapters
  - `ADR-0003`: TypeScript Monorepo with Node 24 and pnpm
  - `ADR-0004`: Dual Storage Model (SQLite Local / PostgreSQL Scale)
  - `ADR-0005`: Sandboxing Strategy (Git Worktrees + Containers + agy Policy)
  - `ADR-0006`: Contract-First Planning & File Ownership Enforcement
  - `ADR-0007`: Mechanically Verified Evidence-Bound Critic Protocol
  - `ADR-0008`: Event-Sourced Append-Only Audit Log
  - `ADR-0009`: Hierarchical Budgeting & Hard Limits
  - `ADR-0010`: Adapter Interface Version Pinning & Conformance
  - `ADR-0011`: Clean-Room Reverse Engineering & Site Study

---

## 3. In Progress / Upcoming (Phase 1)
- [ ] Approval of Phase 0 docs at the review gate.
- [ ] Initialize repository structure (`packages/core`, `packages/adapters`, `packages/sandbox`, `packages/gates`, `packages/mcp-server`, `packages/daemon`, `packages/cli`).
- [ ] Walking Skeleton: One Planner, Two Workers, contract-first generation, worktrees, deterministic gates, and unified diff report.
- [ ] Benchmark comparison on 5 real tasks (Parallel vs. Single Agent).

---

## 4. Blocked / Pending User Decisions
1. **Approval of Phase 0 Docs:** Awaiting user sign-off to proceed to Phase 1.
2. **Targets Confirmation:** Confirm proposed Phase 1 benchmark target (≥25% wall-clock speedup on ≥3 of 5 tasks) or adjust.
3. **Missing CLIs:**
   - `codex` is not on host `PATH`. Must be installed or accessed via container/API.
   - `opencode` is not on host `PATH`. Must be installed or launched via container.
   - `pnpm` will be activated via `corepack enable pnpm`.
4. **Antigravity CLI Isolation Exception:** Confirm acceptance of host execution with `--sandbox` and granular `permissions.allow` for `agy` (due to cached user OAuth credentials).

---

## 5. Known Issues & Quirks
- **Antigravity CLI soft-denial:** Tool permission denials in `agy` exit with return code `0` while printing to stderr. Handlers must inspect stderr and diffs rather than relying solely on the process exit code.
- **Codex API Key in Environment:** Codex CLI warns against ambient API keys accessible to repo build scripts. Gate tests must run in isolated containers stripped of provider keys.
