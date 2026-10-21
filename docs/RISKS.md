# Conclave — Risk Register & Unknowns (Phase 0)

Status: **Phase 0 Specification**  
This register catalogues existential, architectural, compliance, and operational risks identified during Phase 0, including the **mandatory Phase 1 and Phase 3 Kill Criteria**.

---

## 1. Existential (Project-Threatening) Risks

### R-01: Coordination Overhead Exceeds Parallel Speedup (Amdahl's Law)
- **Severity:** Critical (Existential) · **Likelihood:** Medium-High
- **The Threat:** Writing a compilable contract first, provisioning multiple Docker + git worktree sandboxes, running deterministic gates per worktree, and integrating branches may take longer or cost $>1.5\times$ more than a single frontier agent (`Claude Code` or `Codex`) working sequentially in one worktree.
- **Mitigation & Kill Criterion (Phase 1 Gate):**
  - Keep contract generation lean (compilable `.d.ts` / OpenAPI stubs only) and use pre-warmed container images.
  - **PHASE 1 KILL CRITERION:** In Phase 1, we benchmark **10 real tasks** against a single agent measuring wall-clock time, token cost, and verified pass rate. **If parallel execution does not beat single-agent on time or success rate without exceeding $1.5\times$ single-agent cost, we stop immediately and propose architectural changes (or pivot to verification-first rather than parallel-first) before writing Phase 2 code.**

### R-02: Single-Vendor Multi-Session Tools Absorb Basic Parallelism
- **Severity:** High (Existential Moat Risk) · **Likelihood:** High
- **The Threat:** Single-vendor harnesses (Anthropic Claude Code Agent View / Agent Teams, OpenAI Codex Cloud, Cursor Background Agents) and Paperclip itself already let users launch multiple sessions in parallel. If Conclave only offers "run N agents in worktrees," it has zero defensible moat.
- **Mitigation:**
  - Never compete on control-plane plumbing—delegate org charts, tickets, and basic worktrees to **Paperclip** ([ADR-0012](./adr/0012-paperclip-extension-architecture.md)).
  - Concentrate 100% of Conclave's engineering on **cross-vendor verification and conflict-free synthesis** that single-vendor tools cannot offer by definition:
    1. Compilable contract-first conflict serialization ([ADR-0006](./adr/0006-contract-first-ownership.md)).
    2. Cross-family CEGAR critics whose objections must compile and fail on the candidate ([ADR-0007](./adr/0007-evidence-bound-critics.md)).
    3. Multi-family N-version differential testing (`Disagreement Map`, [ADR-0013](./adr/0013-disagreement-map-differential-testing.md)).
    4. Cross-vendor quota failover with zero-transcript semantic handoff ([ADR-0015](./adr/0015-causal-blame-learned-router-and-handoff.md)).

### R-03: Disagreement Map Multiplies Cost Without Catching Bugs Missed by Critics
- **Severity:** High · **Likelihood:** Medium
- **The Threat:** Running 3–4 model families in parallel on the same behavior spec costs 3–4x tokens. Furthermore, because frontier and mid-tier models share overlapping public training data, they may make **correlated errors** (all agreeing on the same faulty edge case), or nondeterministic outputs (timestamps, key ordering) may trigger false divergences.
- **Mitigation & Kill Criterion (Phase 3 Gate):**
  - Restrict Disagreement Map strictly to opt-in high-risk logic/API/transform tasks; use cheaper voters (`Grok Build`, `Meta Muse`) for versions 3 and 4; enforce `TZ=UTC`, fixed PRNG seeds, and output canonicalization; explicitly label unanimous agreement as `EMPIRICAL_CONSENSUS_NOT_PROOF`.
  - **PHASE 3 KILL CRITERION:** Measure the Disagreement Map on the seeded-bug benchmark against the Phase 2 Critic Loop baseline. **If the Disagreement Map adds cost without catching additional real bugs that the Critic Loop missed, we shelve it before Phase 4.**

### R-04: Paperclip Upstream Breaking Changes or Heartbeat Model Mismatch
- **Severity:** High · **Likelihood:** Medium
- **The Threat:** Paperclip is a fast-moving open-source repo (`paperclipai/paperclip`). Its `@paperclipai/adapter-utils` interfaces or REST endpoints may change, and its heartbeat execution model is asynchronous whereas Conclave's inner DAG/critic loop requires synchronous barriers.
- **Mitigation:**
  - Pin `@paperclipai/adapter-utils` to an exact semver version in `package.json`.
  - Isolate all Paperclip interactions inside `packages/paperclip-bridge/`. Conclave's core state machine (`packages/core/`) runs its inner DAG/critic barriers synchronously and reports coarse-grained task/budget checkpoints to Paperclip.

---

## 2. Provider, Legal & Compliance Risks

| ID | Risk | Impact | Likelihood | Concrete Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| **R-05** | **Meta Muse Regional Restrictions & Contributor Tier Data Logging** | High | High | Meta's `api.meta.ai` enforces strict geographic gates (VPN bypass violates ToS) and defaults Coding Harness tiers to *Contributor Models* (which permit training on prompts/code). Mitigation: `adapter.health()` checks regional availability cleanly; default config uses *Standard Model* IDs; Pre-Run Disclosure UI warns whenever a `contributor_or_unpaid` tier is active. |
| **R-06** | **Nested Sub-Agent Cost Explosion in Grok Build / Claude / Muse Code** | High | Medium | Vendor CLIs that spawn internal sub-agents can turn 1 worker task into 10 recursive model calls behind Conclave's back. Mitigation: Adapters hard-disable internal sub-agent tools (`claude --disallowedTools "Agent,Task"`, `GROK_CONFIG maxSubagents: 0`) and conformance tests verify 0 nested spawns. |
| **R-07** | **Antigravity CLI (`agy`) Host OAuth vs. Container Isolation** | Medium | High | `agy` v1.4.4 relies on cached interactive OAuth credentials on the host (`~/.gemini`) and exits `0` on soft-denied tool calls. Mitigation: Never copy `~/.gemini` OAuth tokens into containers; run `agy` on host only in local mode with `--sandbox` + strict `permissions.allow` (or use containerized `gemini-api` with `GEMINI_API_KEY`); parse `stderr` + diffs for soft-denies. |
| **R-08** | **Clean-Room Contamination or Copyleft License Bleed in Site-Study Mode** | High | Low-Med | Studying a GPL/AGPL or proprietary reference repo could taint the implementation if code is copied into the prompt. Mitigation: Strict 2-agent Chinese-Wall pipeline ([ADR-0011](./adr/0011-clean-room-site-study.md)), SPDX license gate blocking copyleft source ingestion, and automated similarity/taint scanning on `behavior.spec.md`. |
| **R-09** | **CLI Flag Churn Across Vendor Updates** | Medium | High | Vendors frequently deprecate CLI flags (e.g., Codex removing `--full-auto`). Mitigation: Version pinning in `ProviderCapabilities.pinnedVersionRange` + automated conformance suite (`packages/adapters/test/conformance.spec.ts`) + OpenCode HTTP server as a model-agnostic fallback harness. |

---

## 3. Operational & Windows Host Risks

| ID | Risk | Impact | Likelihood | Concrete Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| **R-10** | **Windows NTFS `git worktree` & Docker Bind-Mount Latency** | Medium | Medium | Creating multiple git worktrees and mounting them into Linux containers on Windows Docker Desktop (WSL2 backend) can incur file-system I/O overhead. Mitigation: Measure worktree + container cold-start overhead in Phase 1; use shallow local clones or container-native volumes synced via `git fetch`/`git format-patch` if bind mounts exceed 3s. |
| **R-11** | **Missing Vendor CLIs on Developer Machine** | Medium | High | Currently `codex`, `opencode`, `grok`, `muse`, `openclaw`, and `paperclipai` are not on `PATH` on this machine (only `agy` v1.4.4 and `claude` v2.1.227 are installed). Mitigation: `conclave doctor` checks all configured adapters before a run; Phase 1 can run immediately with `claude` + `agy` (or install `codex` / `opencode` via npm). |
| **R-12** | **Failure-to-Skill Context Rot or Poisoning** | Medium | Medium | Accumulating dozens of auto-compiled `SKILL.md` rules could bloat prompts or persist a prompt injection from a malicious error log. Mitigation: Strict glob scoping (`applies_to_globs`), security sanitization before writing skills, and automatic ROI pruning after $K=10$ runs ([ADR-0014](./adr/0014-failure-to-skill-compiler.md)). |
