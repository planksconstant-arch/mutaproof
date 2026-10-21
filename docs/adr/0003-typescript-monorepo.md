# ADR-0003: TypeScript Monorepo with Node.js 24 and pnpm Workspaces

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Conclave comprises several distinct sub-systems: an MCP server, CLI, domain orchestrator daemon, sandboxing manager, gate verification runners, adapters, and a React web monitor. We require strict type safety across domain models and adapter boundaries, rapid local rebuilds, and deterministic dependency resolution.

## Decision
1. **Language & Runtime:** TypeScript (strict mode enabled across all packages) running on Node.js 24 LTS.
2. **Package Manager:** `pnpm` workspaces, enabled deterministically via Node's built-in `corepack enable pnpm` to avoid requiring global manual package manager installations.
3. **Monorepo Structure:**
   - `packages/core`: Pure domain types, state machines, budget ledger, audit event definitions.
   - `packages/adapters`: Normalized provider bridges and conformance test harnesses.
   - `packages/sandbox`: Git worktree and Docker container lifecycle.
   - `packages/gates`: Deterministic check runners and critic evidence validators.
   - `packages/mcp-server`: Official `@modelcontextprotocol/sdk` integration.
   - `packages/daemon`: Background orchestrator process, queue runner, and local REST/SSE API.
   - `packages/cli`: Command-line management tool (`conclave`).
   - `packages/ui`: React + Vite web dashboard.

## Consequences
- **Positive:** Type-sharing eliminates schema mismatch bugs between daemon, adapters, and UI; atomic versioning; fast local installs via pnpm hard-linking.
- **Negative:** Monorepo tooling setup overhead; requires consistent TypeScript configuration across sub-packages.
