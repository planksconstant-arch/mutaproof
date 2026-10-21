# ADR-0013: Disagreement Map — Property-Guided N-Version Differential Testing

- **Status:** Accepted (Phase 0 — Scheduled for Phase 3 with Kill Criterion)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Even when code passes deterministic unit tests and a single cross-family critic, subtle edge-case bugs (off-by-one boundaries, serialization edge cases, state-machine races, silent precision loss) often slip through because both the author's unit tests and a single reviewer suffer from blind spots. Conversely, asking multiple LLM critics to debate in prose wastes tokens without producing executable proof.

## Decision
For modules tagged high-risk (`security`, `auth`, `billing`, `schema`, `parser`, `algorithm`) or explicitly opted-in per task, Conclave executes an **N-Version Differential Testing pipeline ("Disagreement Map")**:

1. **Independent Multi-Family Sandboxes ($N = 3\text{..}4$):**
   - Given the frozen behavior contract from the Planner (or Site-Study spec), 3 to 4 distinct model families (e.g., Anthropic Claude, OpenAI Codex, Google Gemini/Antigravity, xAI Grok Build, Meta Muse) independently implement the specification in isolated sandboxes with zero shared context.
   - Lower-cost models (Grok Build, Meta Muse) serve as cost-effective additional voters alongside frontier models.
2. **Property-Based Shared Input Generation with Fixed Seeds:**
   - A dedicated test-generator step synthesizes $M$ shared inputs (combining contract boundary cases and property-based generators via `fast-check` with a fixed PRNG seed).
3. **Output Canonicalization & Determinism Enforcement:**
   - Before comparison, the harness freezes clock/timezone/locale (`TZ=UTC`, mocked RNG/time) and runs outputs through a canonical normalizer (sorting unordered collections, stripping ephemeral IDs/timestamps, applying float epsilon bounds) to prevent false divergence from nondeterministic noise.
4. **Executable Divergence Matrix & Tiebreaker Escalation:**
   - The harness executes all $N$ implementations against all $M$ inputs and computes an $N \times M$ equivalence matrix:
     - **Divergent inputs ($y_{A}(x_i) \neq y_{B}(x_i)$):** Routed to a **Tiebreaker Agent** (or human) with the exact input $x_i$ and the conflicting outputs as concrete executable evidence.
     - **Full agreement ($y_1 = y_2 = \dots = y_N$):** Marked as **`EMPIRICAL_CONSENSUS_NOT_PROOF`**. Because LLMs share pretraining corpora and exhibit correlated errors, majority or unanimous agreement is **never** presented to the user as formal proof of correctness.
5. **Scope Restriction & Phase 3 Kill Criterion:**
   - Enabled **only** for comparable input/output domains (pure logic, APIs, data transforms, parsers, state machines) and disabled for UI aesthetics.
   - **Kill Criterion (Phase 3 Gate):** Measured against the Phase 2 Critic Loop baseline on the seeded-bug benchmark. If the Disagreement Map multiplies cost without catching additional real bugs that the Critic Loop missed, it will be shelved/disabled by default.

## Consequences
- **Positive:** Replaces subjective LLM opinion with executable behavioral divergence; turns cheaper models (Grok, Muse) into high-leverage differential fuzzing voters; provides ground-truth reliability signals to train the Learned Router.
- **Negative:** Multiplies token and sandbox cost by $N$ (3–4x) on opted-in tasks; requires output canonicalization to suppress flaky false positives.
