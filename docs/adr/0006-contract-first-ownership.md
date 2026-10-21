# ADR-0006: Contract-First Planning and Strict File Ownership Enforcement

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
If multiple coding agents start writing code simultaneously without established boundaries, the database agent creates tables that don't match the backend API, and the UI agent builds components targeting imaginary endpoints. Additionally, agents inevitably modify files outside their assigned scope (e.g. rewriting common utilities or configuration).

## Decision
1. **Contract-First Generation:** Before any worker agent is released from scheduling, the Planner must commit a `contract/` directory containing:
   - `api.openapi.yaml` (or typed TypeScript contracts)
   - `schema.sql` (database schema migrations and entities)
   - `ownership.yaml` (file glob mappings defining exact read/write permissions per task)
   - `acceptance/` (formal test scenarios representing intent)
2. **Mechanical File Ownership Validation:**
   - Workers receive `contract/` as read-only.
   - When a worker finishes an attempt, Conclave parses the git diff. If any modified or created file falls outside the globs specified in `ownership.yaml`, the attempt is automatically rejected without advancing to the critic phase.

## Consequences
- **Positive:** Parallel tasks are decoupled through explicit interfaces; eliminate out-of-order coordination chaos; deterministic enforcement prevents file-stepping.
- **Negative:** Upfront planning phase adds initial latency before worker execution begins.
