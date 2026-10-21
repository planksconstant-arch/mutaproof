# ADR-0007: Mechanically Verified Evidence-Bound Critic Protocol

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
A major pitfall in multi-agent workflows is "sycophancy vs. hyper-critical nitpicking." When an agent is prompted to act as a "critic" or instructed to be "negative," it frequently hallucinates defects, flags non-existent style issues, or enters endless debate loops with the author agent.

## Decision
1. **Cross-Family Critic Assignment:** The critic model must come from a different foundational model family than the author (e.g. Google model reviewing OpenAI output, or OpenAI model reviewing Anthropic/Google output).
2. **Evidence-Bound Requirement:** A critic cannot raise textual opinions or subjective suggestions. Every objection must provide a concrete, executable artifact:
   - `failing_test`: A test file that fails on candidate code but passes or conforms to contract.
   - `repro_command`: A command reproducing a runtime exception.
   - `counterexample`: A structured payload demonstrating an invariant breach.
   - `static_finding`: An error emitted by a verified deterministic tool (Semgrep, ESLint, TypeScript compiler).
3. **Mechanical Verification:** Conclave automatically runs the provided evidence in a sandbox. If the evidence fails to execute or reproduce the problem, the objection is thrown out.
4. **Two-Round Cap & Escalation:** Tasks allow a maximum of two revision cycles between author and critic. If unresolved, the task escalates to the squad lead or human.

## Consequences
- **Positive:** Eliminates hallucinated objections and subjective bikeshedding; grounds review in objective, reproducible code artifacts; ensures rapid termination.
- **Negative:** Critics must spend extra tokens constructing complete test scripts rather than quick textual summaries.
