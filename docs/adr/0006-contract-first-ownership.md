# ADR-0006: Compilable Contract-First Planning, Automatic Conflict Serialization & Single-Owner Shared Configs

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Standard multi-agent orchestrators (including basic Paperclip worktree setups) allow multiple agents to start coding in parallel immediately from prose tickets. Even when file-level locks are added, two failure modes regularly break integration:
1. **Interface Drift:** Worker A changes an exported function or type signature in `types.ts` while Worker B codes against an incompatible assumption in `routes.ts`.
2. **Shared Config Collisions:** Multiple workers simultaneously edit `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, or `schema.prisma`, creating guaranteed merge conflicts.

## Decision
1. **Compilable Contract-First Generation:** Before any worker worktree is forked, the root Planner must write and commit a `contract/` directory and shared interface stubs to the run's base branch:
   - `api.openapi.yaml` and/or compilable TypeScript `.d.ts` / Zod interface files (`tsc --noEmit` must pass on the stubs before workers start).
   - `schema.sql` / database migration blueprint.
   - `ownership.yaml`: maps each DAG task ID to allowed write globs (`write_globs[]`), read-only paths, and logical resources (`db_migrations`, `lockfile`).
   - `acceptance/`: executable contract/acceptance tests encoding the user's intent.
2. **Automatic Conflict Serialization in the DAG:**
   - The DAG compiler inspects `ownership.yaml` before scheduling. If Task $A$ and Task $B$ have overlapping `write_globs` or touch the same mutable resource, Conclave **automatically inserts a topological dependency edge ($A \rightarrow B$)** so they execute sequentially rather than in parallel.
3. **Single Owner Per Phase for Shared Config Files:**
   - Shared configuration files (`package.json`, `pnpm-lock.yaml`, `tsconfig.json`, database schemas) may have **at most one designated owner task per phase**. All other workers mount those files read-only.
4. **Mechanical Diff Enforcement:**
   - After an attempt finishes, Conclave inspects `git diff --name-only`. Any modification outside the task's `write_globs` immediately fails the attempt before critic review.

## Consequences
- **Positive:** Eliminates both git merge conflicts and semantic type-boundary drift across parallel workers; makes parallel merges deterministic.
- **Negative:** Adds an upfront contract compilation step (typically 15–30 seconds) before parallel workers launch.
