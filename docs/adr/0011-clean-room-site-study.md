# ADR-0011: Clean-Room Site-Study Mode with Reference-as-Oracle ($V_0$)

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Users often want to study an existing website or open-source reference repository and build an equivalent capability in their own codebase. Naive "clone this site/repo" tools scrape DOM/CSS or copy source code directly into the prompt, exposing users to copyright infringement, license contamination (e.g., AGPL/GPL bleed into commercial repos), and brittle surface-level clones.

## Decision
1. **Strict Two-Agent Chinese-Wall Pipeline:**
   - **Agent 1 — Behavioral Analyst (Dirty Room):** Observes only the public behavior of the reference site or repository and outputs a vendor-neutral **Behavior Specification (`behavior.spec.md` + OpenAPI / state-transition table)**.
   - **Taint & Similarity Gate:** A deterministic scanner checks `behavior.spec.md` against the reference source/DOM to ensure zero proprietary code blocks, CSS bundles, copy, or visual assets are copied.
   - **Agent 2 — Clean-Room Implementer (Clean Room):** Receives *only* the validated `behavior.spec.md` and the target project's contract—never the reference repository or site source.
2. **SPDX License Check & Attribution Ledger:**
   - When a reference repository is provided, Conclave inspects its `LICENSE` / SPDX identifier prior to analysis:
     - Permissive licenses (`MIT`, `Apache-2.0`, `BSD-3-Clause`, `ISC`): allowed; provenance and required attribution notices are automatically recorded in `ATTRIBUTION.md`.
     - Copyleft (`GPL-*`, `AGPL-*`, `SSPL`) or missing/proprietary licenses: code inspection is blocked by default unless explicitly overridden for black-box behavioral observation only, with legal warning logged.
3. **Reference Implementation as Behavioral Ground-Truth Oracle ($V_0$):**
   - Where legally permitted by the reference license, the reference implementation is wired into the **Disagreement Map ([ADR-0013](./0013-disagreement-map-differential-testing.md))** as **Voter $V_0$ (Ground-Truth Behavioral Suite)**. Shared generated inputs are executed against both the reference ($V_0$) and the clean-room implementation until behavioral divergence reaches zero.

## Consequences
- **Positive:** Enforces a provable, audit-logged clean-room separation; prevents license contamination; turns reference repos into executable behavioral test suites rather than copy-paste sources.
- **Negative:** Requires two distinct agent passes and black-box harness wrapping.
