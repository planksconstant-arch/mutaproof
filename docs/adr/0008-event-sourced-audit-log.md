# ADR-0008: Event-Sourced Append-Only Audit Log with Hash Chaining

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Debugging multi-agent systems is notoriously difficult when agents overwrite state or when an error occurs deep in a recursive call tree. Furthermore, security auditing requires non-repudiation: proving exactly which agent proposed which diff, which critic approved it, and which secrets were injected.

## Decision
1. Conclave stores all execution history in an append-only event stream (`events` table).
2. Each event record contains: `seq`, `run_id`, `timestamp`, `actor`, `event_type`, `payload` (with sensitive strings automatically redacted via regex and known-key matching), `prev_hash`, and `hash`.
3. The cryptographic hash chain (`SHA-256(prev_hash + seq + timestamp + payload)`) ensures log entries cannot be modified or reordered after the fact.
4. Run replays and time-travel inspections can reconstruct the exact state of any task at any step.

## Consequences
- **Positive:** Complete visibility into agent decisions; deterministic playback for debugging failed runs; tamper-evident audit trail for enterprise compliance.
- **Negative:** Storage size grows monotonically over long runs; redacting credentials before hashing requires vigilant sanitization logic.
