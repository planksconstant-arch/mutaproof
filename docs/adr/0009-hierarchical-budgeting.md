# ADR-0009: Hierarchical Budgeting and Hard Limit Enforcement

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Multi-agent systems with recursive task spawning and multi-round loops can easily trigger catastrophic financial spend ("Denial of Wallet") if a worker enters an uncontrolled retry loop or spawns excessive child tasks.

## Decision
1. **Tree-Structured Budget Ledger:**
   - Every Run is initialized with an immutable root budget containing constraints: `max_cost_usd`, `max_tokens`, `max_wall_clock_seconds`, `max_depth` (≤3), and `max_fanout` (≤4).
   - When a parent task spawns child tasks, it must explicitly delegate a slice of its remaining unreserved budget to each child. A child's budget can never exceed its parent's remaining pool.
2. **Two-Phase Reservation & Settlement:**
   - Prior to scheduling a worker attempt, Conclave places a pessimistic budget reservation.
   - If the reservation would exceed the task's or root run's ceiling, the spawn request fails immediately.
   - Once the attempt terminates, the actual token spend and cost are settled against the reservation, and any unused remainder is returned to the budget pool.
3. **Hard Limit Halts:**
   - Breaching any threshold halts the run, cancels active child containers via `adapter.cancel()`, and preserves worktrees on branch `conclave/<run>/...` without deleting progress.

## Consequences
- **Positive:** Guaranteed protection against unexpected API bills; mathematical bounds on recursive execution; prevents zombie processes.
- **Negative:** Requires conservative initial estimations, which may reject tasks if initial budgets are configured too narrowly.
