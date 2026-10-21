# ADR-0011: Clean-Room Reverse Engineering & Site Study via Behavioral Specs

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Developers frequently wish to learn from or rebuild components inspired by existing websites, reference designs, or open-source repositories. However, directly extracting, scraping, or copying proprietary front-end assets, styling code, or client bundles exposes developers and users to severe copyright violations, DMCA liabilities, and Terms of Service breaches.

## Decision
1. **Two-Stage Clean-Room Pipeline:**
   - **Stage 1 (Observer Agent):** Analyzes the public, black-box behavior of the reference application or repository. It generates ONLY an abstract, vendor-neutral **Behavior Specification** (`behavior.spec.md` or OpenAPI spec): user flows, observable state transitions, public request/response shapes, and UI interaction contracts. No proprietary CSS, HTML templates, or decompiled code are retained.
   - **Stage 2 (Implementer Agent):** An independent worker agent—which has never observed the original source website or repo—implements the feature from scratch using the Behavior Specification alone.
2. **License Auditing & Attribution:**
   - For open-source reference repositories, Conclave scans the repository license using SPDX identifier detection. If the license is incompatible with the target project, ingestion is blocked.
   - Appropriate notices and copyright attributions are automatically appended to `ATTRIBUTION.md`.

## Consequences
- **Positive:** Protects users and organizations against intellectual property infringement claims; aligns with established legal clean-room engineering precedents.
- **Negative:** Adds indirection and token cost compared to raw code scraping.
