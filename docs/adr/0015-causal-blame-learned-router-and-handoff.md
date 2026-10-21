# ADR-0015: Causal-Blame Contextual Bandit Router and Zero-Transcript Failover

- **Status:** Accepted (Phase 0 — Scheduled for Phase 4)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Static model routing ("always use Claude for backend, Gemini for UI") breaks down in practice because model capabilities shift across releases, API prices vary by 10x, and providers impose rolling rate limits (e.g., 429s or 5-hour quota windows). Furthermore, naive outcome tracking penalizes a worker model even when a task failed due to a broken Planner contract or a pre-existing broken repo build. Finally, when a failover occurs mid-run, dumping 100k tokens of raw conversation history into a backup provider wastes budget and degrades reasoning quality.

## Decision
1. **Configurable Role Priors, Learned Overrides:**
   - Default priors (`Claude Code` = core logic, `Codex` = DB/infra, `Antigravity` = UI, `Grok Build` / `Muse` = fast voters & overflow) act only as cold-start priors (`Beta(α₀, β₀)`).
   - The Router scores eligible `(provider, model)` candidates per `(task_type, ast_complexity_bucket, language)` using Thompson Sampling over measured pass rate, normalized cost, and p50 latency:
     $$\text{Score}(m \mid \tau) = \hat{p}_{\text{Thompson}}(m, \tau) - \lambda_{\text{cost}} \cdot \widehat{\text{Cost}}(m, \tau) - \lambda_{\text{lat}} \cdot \widehat{\text{Latency}}(m, \tau)$$
2. **Causal Blame Attribution (Stage-Isolated Updates):**
   - Posteriori updates (`α++` or `β++`) are applied **only** when blame is causally attributed to that agent role:
     - If `tsc` fails on the Planner's initial contract stub $\rightarrow$ penalize Planner model, **not** Worker.
     - If container startup or registry network fails $\rightarrow$ mark Environment fault, **not** Worker.
     - If Critic raises an objection whose test passes on the candidate (false positive) $\rightarrow$ penalize Critic precision score, **not** Author.
     - If Disagreement Map proves Worker $A$ diverged from $N-1$ peers + oracle $\rightarrow$ penalize Worker $A$, reward agreeing peers.
3. **Live Quota, Cooldown & Pre-Run Exclusion Filter:**
   - Before scoring, the router filters out any provider that is: (a) excluded by the user for this project, (b) in an active `429` / `Retry-After` cooldown window in `provider_state`, or (c) at its `maxConcurrency` limit.
4. **Zero-Transcript Task-Boundary Failover:**
   - Failover never occurs mid-turn and **never transfers raw chat transcripts** across providers.
   - Instead, the orchestrator constructs a compact (`< 1,000 tokens`) schema-validated **Semantic Handoff Packet** containing:
     - `contract_ref` (frozen contract SHA)
     - `intent` and `decisions[]`
     - `git_diff` (current unified diff in the worktree)
     - `gate_report` (passing tests + exact failing test output)
     - `remaining_work[]`

## Consequences
- **Positive:** Adapts automatically to model quality, price, and rate limits; prevents poisoning router weights on non-worker faults; guarantees zero lost git work and minimal token overhead during rate-limit failovers.
- **Negative:** Requires ~10–20 task runs per bucket before learned posteriors dominate cold-start priors.
