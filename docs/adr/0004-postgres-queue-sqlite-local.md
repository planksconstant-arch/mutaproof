# ADR-0004: Dual Storage Model — SQLite for Local Mode, PostgreSQL for Multi-Worker Queue

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Developers running Conclave on a laptop need a zero-friction, single-command startup experience without being forced to install or configure external database servers. However, teams or scaled deployments running dozens of parallel agents across multiple host nodes require atomic queue locking, concurrent writes, and transactional state updates.

## Decision
1. Implement a unified Repository Data Access Layer supporting two interchangeable database drivers:
   - **Local Mode (Default):** Embedded SQLite (via `better-sqlite3` or SQLite WASM) for zero-dependency local runs. Queuing uses in-memory or transactional SQLite locks.
   - **Scale Mode:** PostgreSQL 16+ utilizing `FOR UPDATE SKIP LOCKED` for rock-solid distributed job queuing and concurrent worker orchestration without requiring a separate Redis cluster initially.
2. Migrations and schemas are written to maintain compatibility across both SQLite and Postgres dialect constraints.

## Consequences
- **Positive:** Zero configuration required for solo developer laptop onboarding; clean scaling path for multi-machine swarms without introducing Redis complexity early.
- **Negative:** Schema abstractions must avoid PostgreSQL-specific proprietary types and maintain cross-dialect testing.
