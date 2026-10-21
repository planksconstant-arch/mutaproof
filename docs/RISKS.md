# Conclave — Risks & Unknowns Matrix

Status: **Phase 0 Draft**  
This document catalogues every risk and unknown identified during Phase 0, including structural challenges that could threaten the viability of the entire project.

---

## 1. Project-Threatening (Existential) Risks

### 1.1 The Coordination Penalty Exceeds Parallel Speedup (Amdahl's Law)
- **The Threat:** Coordinating 3 agents (generating OpenAPI contracts, spinning up git worktrees, executing deterministic gates, passing handoff notes, running cross-family critics, and resolving merge conflicts) may take longer and cost 4x more than simply asking a single frontier model (like Claude 3.7/Sonnet or GPT-4.5) to complete the task sequentially.
- **Why It Threatens The Idea:** If parallel multi-agent execution does not beat single-agent wall-clock time or deliver higher verified accuracy, the core value proposition collapses.
- **Phase 1 Validation Gate:** Phase 1 mandates benchmarking 5 real coding tasks against a single agent. If there is no measurable speedup (≥25% faster on ≥3 of 5 tasks), work stops to redesign or pivot before building complex routers and UI.

### 1.2 Vendor Lock-in & Headless Interface Churn
- **The Threat:** AI providers (OpenAI Codex CLI, Google Antigravity CLI, Anthropic Claude Code) frequently overhaul their CLI flags, output formats, and authentication flows. For example, OpenAI recently deprecated `--full-auto`, and Google sunset Gemini CLI in favor of Antigravity CLI.
- **Why It Threatens The Idea:** Conclave could turn into an endless game of whack-a-mole maintaining fragile adapters against rapidly shifting CLI binaries.
- **Mitigation:**
  - Conformance test suites per adapter executed in CI on version bumps.
  - OpenCode as a model-agnostic fallback HTTP server that stabilizes agent interaction behind standard OpenAPI specs.
  - Rigid adapter pinning (ADR-0010).

### 1.3 Terms of Service & Automated Account Bans
- **The Threat:** Automated orchestration using interactive CLI credentials (e.g. `agy` cached OAuth or Claude Code session keys) might violate provider consumer terms regarding automated harness orchestration, triggering account suspension.
- **Mitigation:**
  - Strict Local-First BYOC (Bring Your Own Credentials) design (ADR-0001). Conclave does not run multi-tenant proxy servers.
  - Dedicated API key support (e.g. direct Gemini API, OpenAI API key) for headless environments.

---

## 2. Technical & Architectural Unknowns

### 2.1 Semantic Merge Conflicts in Multi-Agent Integration
- **Risk:** Even with `ownership.yaml` path partitioning, workers often introduce semantic conflicts (e.g. Worker A alters the parameter signature of a shared utility that Worker B imports). Git merge succeeds cleanly, but integrated gate tests fail.
- **Mitigation:**
  - Strict contract-first generation (`contract/api.openapi.yaml` and exported TypeScript interfaces committed before workers start).
  - Integrator step runs the full test suite on the merged branch; if integrated gates fail, a repair task is dynamically scheduled with the combined diff.

### 2.2 Flaky or Hallucinated Critic Evidence
- **Risk:** A critic generates a `failing_test` that fails due to environmental differences (missing port, unresolved package) rather than a genuine bug in the author's candidate, causing false alarms and wasted revision rounds.
- **Mitigation:**
  - Conclave mechanically runs the critic's evidence in an identical clean sandbox against *both* the contract baseline and the candidate.
  - Critic precision is tracked and penalized for false positives, feeding into the router's model scoring.

### 2.3 Antigravity CLI Host Credential Sandbox Tradeoff
- **Risk:** `agy` v1.4.4 requires interactive OAuth cached in `~/.gemini/antigravity-cli`. Running `agy` in a Docker container requires mounting or copying host tokens into the container.
- **Mitigation:**
  - In Phase 0/1 local mode, `agy` runs directly on the host using `--sandbox` and strict `permissions.allow` rules rather than inside Docker, while test gates and build scripts run in hermetic containers (ADR-0005).

---

## 3. Operational & Environmental Risks

| Risk | Impact | Likelihood | Mitigation Strategy |
|---|---|---|---|
| **Missing CLIs on Developer Hosts** | High | High | `status` check during setup; clear diagnostic errors; support for fallback providers (Gemini API direct or OpenCode container). |
| **Denial of Wallet (Runaway Token Spend)** | High | Medium | Hierarchical budget ledger with hard upfront reservations and automatic process termination. |
| **Port & Container Resource Starvation** | Medium | Medium | Dynamic port range allocator (e.g., 40000–49999); hard container CPU/memory limits in Docker daemon. |
| **Model Family Homogeneity** | Medium | High | On environments with only Google & OpenAI keys, cross-family critic diversity is restricted to 2 providers. OpenCode allows routing to external OpenRouter/Anthropic when keys are provided. |

---

## 4. Unknowns to Resolve in Phase 1

1. **`agy` Headless Performance:** What is the average cold-start latency of `agy -p` when running in a worktree compared to direct API calls?
2. **Worktree Creation Overhead:** How many milliseconds does `git worktree add` take on Windows NTFS across large repos (>50k files)?
3. **OpenCode Server Concurrency:** Can a single `opencode serve` process reliably manage multiple independent worker sessions without cross-talk?
