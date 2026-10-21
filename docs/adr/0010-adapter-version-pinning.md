# ADR-0010: Adapter Interface Version Pinning and Automated Conformance Tests

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
CLI tools and server daemons for AI agents evolve without notice. Options that worked in one release (e.g. `--full-auto`, `--json-schema`) can be modified, deprecated, or removed, which silently breaks orchestrator workers.

## Decision
1. **Explicit Version Pinning:**
   - Every provider adapter documents the exact verified version in code and metadata.
   - At startup, `adapter.healthCheck()` interrogates the binary version. If a minor or major version discrepancy is detected, Conclave emits a loud warning and requires explicit developer confirmation to run unpinned versions.
2. **Automated Conformance Test Suite:**
   - The `packages/adapters` package provides an executable conformance test suite (`adapter-conformance.ts`).
   - Any adapter implementation must pass standard tests: running a simple task, verifying JSON output parsing, validating schema constraints, asserting cancellation behavior, and measuring usage reporting accuracy.

## Consequences
- **Positive:** Protects against silent breaking changes from vendor updates; makes adding new model providers transparent and testable.
- **Negative:** Upgrading local CLI versions requires bumping adapter pins and running conformance checks.
