# Conclave — Project Status & Gate Ledger

Last Updated: **2026-10-21** (Phase 0 Discovery & Architecture Gate)

---

## 1. Current Phase: Phase 0 — Discovery & Architecture (No Feature Code)

- **Gate Status:** **STOPPED AT GATE 0 — Awaiting User Approval.**
- **Code Status:** Zero feature code written (strictly adhering to Phase 0 rules).

---

## 2. Completed in Phase 0

- [x] **Paperclip Extension Audit (`docs/PROVIDERS.md` §2 & `ADR-0012`):** Audited `paperclipai/paperclip` (`@paperclipai/adapter-utils`, `ServerAdapterModule`, `AdapterExecutionContext`, `POST /api/adapters` mutable registry, and built-in `claude_local`, `codex_local`, `gemini_local`, `opencode_local`, `openclaw` adapters). Verified that building **on top of Paperclip** without forking is viable via a Layer-2 Engineering Brain + Paperclip Adapter Bridge.
- [x] **Official Provider Docs & Local CLI Audit (`docs/PROVIDERS.md` §1 & §3):**
  - Verified local installation of `claude` (`v2.1.227` — including `--bare`, `-p`, `--output-format stream-json`, `--json-schema`, `--max-budget-usd`, `--disallowedTools`) and `agy` (`v1.4.4`).
  - Verified official headless/API specifications for **OpenAI Codex CLI**, **OpenCode (`opencode serve`)**, **xAI Grok Build (`grok -p --output-format streaming-json` & `grok agent stdio` ACP)**, **Meta Muse (`https://api.meta.ai/v1` OpenAI/Anthropic-compatible endpoints & `Muse Code`)**, and **OpenClaw (`openclaw_gateway` webhooks & `SKILL.md` hierarchy)**.
- [x] **Provider Terms of Service Matrix (`docs/PROVIDERS.md` §4):** Compiled official Terms URLs, programmatic auth requirements, data retention/training policies, Meta Muse Standard vs. Contributor model rules, regional restrictions, and sub-agent fan-out controls.
- [x] **System Architecture (`docs/ARCHITECTURE.md`):** Specified all 8 core features (Compilable Contract-First Planner with automatic conflict serialization and single-owner shared configs, Recursive Agent Tree $\le 3$, CEGAR Evidence-Bound Critics, Disagreement Map N-Version Differential Testing, Causal-Blame Learned Router with `<1KB` handoff notes, Speculative Execution, Scoped Failure-to-Skill Compiler, and Clean-Room Site-Study with Reference-as-Oracle $V_0$).
- [x] **Provider Adapter Interface (`docs/ADAPTER_INTERFACE.md`):** Defined `ProviderAdapter` (`run_task`, `report_usage`, `report_limits`, `cancel`, `health`), `SubagentControlPolicy` (`disableInternalSubagents: true`), `DataPolicyTier`, Paperclip `ServerAdapterModule` bridge, and the Phase 5 conformance test suite.
- [x] **STRIDE Threat Model (`docs/THREAT_MODEL.md`):** Documented trust boundaries, two-container credential isolation (Adapter container vs. credential-free Gate container), OpenClaw channel allowlisting, synchronous output secret-scanning, pre-run provider disclosure/exclusion, and supply-chain controls (pinned deps, lockfiles, SBOM, signed releases).
- [x] **Risk Register & Kill Criteria (`docs/RISKS.md`):** Documented existential risks (`R-01` through `R-04`) and operational/compliance risks (`R-05` through `R-12`), including the hard **Phase 1 Kill Criterion** ($\le 1.5\times$ cost for parallel speedup/quality on 10 real tasks) and **Phase 3 Kill Criterion** (Disagreement Map must catch bugs missed by the Phase 2 Critic Loop).
- [x] **Architecture Decision Records (`docs/adr/0001`–`0015`):** Completed 15 ADRs covering every major architectural and security decision.

---

## 3. In Progress

- None (Paused at Phase 0 Gate awaiting user review).

---

## 4. Known Gaps & Environment Inventory Findings

1. **CLIs Installed Locally Today:**
   - `claude` (`v2.1.227`) ✅ and `agy` (`v1.4.4`) ✅ are installed on `PATH`, along with `node` (`v24.19.0`), `corepack`, `git` (`v2.51.0`), and `docker` (`v29.4.3`).
   - `codex`, `opencode`, `grok`, `muse`, `openclaw`, and `paperclipai` are currently **not on `PATH`** on this Windows host.
   - *Impact on Phase 1:* Phase 1 (Walking Skeleton: Paperclip layer + Planner + 2 Workers) can either use `claude` + `agy` immediately (giving us two distinct model families: Anthropic + Google) or we can install `paperclipai` and `@openai/codex` / `opencode` via `pnpm`/`npm` at the start of Phase 1.
2. **Meta `Muse Code` CLI Flag Verification:**
   - While Meta's `https://api.meta.ai/v1` (OpenAI Responses/Chat Completions and Anthropic Messages compatible API for `muse-spark-1.3` and `muse-wonder-1.0`) is fully documented and verified for use via OpenCode or direct SDK, the standalone `Muse Code` CLI binary (`dev.meta.ai/install.sh`) is not installed on this machine. We have flagged native `Muse Code` CLI sub-agent fan-out flags as ⚠️ unverified until tested against a live binary in Phase 5, using `api.meta.ai/v1` as the primary verified path.

---

## 5. Decisions Needing Your Confirmation to Pass Gate 0

1. **Project Name:** The repository documents use **Conclave** (`@conclave/*`). Confirm keeping **Conclave**, or specify a different name for `<PROJECT_NAME>`.
2. **Phase 1 Worker Pair (Given Local CLI Inventory):** Both `claude` (`v2.1.227`, Anthropic) and `agy` (`v1.4.4`, Google) are already installed on this machine. For Phase 1's 2 workers, should we:
   - **(Option A - Recommended):** Use `claude` + `agy` (and install `codex` / `paperclipai` via npm if you have `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` ready), or
   - **(Option B):** Use another specific pair of providers for the Phase 1 benchmark?
3. **Phase 1 Benchmark Repository (10 Real Tasks):** Do you have a target repository for the 10-task Phase 1 benchmark, or should we construct a reproducible TypeScript + SQLite/Postgres service benchmark repo in `bench/` with 10 real multi-file feature/bugfix tasks?
4. **Antigravity (`agy`) Host-Sandbox Policy (`ADR-0005`):** Confirm that in local mode, running `agy` on the host with `--sandbox` + strict `permissions.allow` (while running all build/lint/test gates inside hermetic Docker containers) is acceptable, or whether you prefer using containerized `gemini-api` (`GEMINI_API_KEY`) for all Google worker runs.
5. **Approval to Proceed to Phase 1:** Confirm if Gate 0 is approved to start Phase 1 (Walking Skeleton).
