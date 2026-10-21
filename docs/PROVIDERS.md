# Conclave — Provider Interfaces, Paperclip Extension Audit & Terms Matrix

Last Verified: **2026-10-21**  
Rule: Use only official, documented CLIs, SDKs, and APIs. Never scrape session cookies, spoof clients, or extract OAuth tokens. Every flag, endpoint, and terms constraint below is pinned to its official source URL. Adapters must cite these URLs in code comments and re-verify on version bumps ([ADR-0010](./adr/0010-adapter-version-pinning.md)).

Legend: ✅ Verified from official docs · 🔎 Verified locally on this machine · ⚠️ Unverified / requires runtime or legal confirmation

---

## 1. Local Machine Inventory (`2026-10-21`)

 probed via PowerShell `Get-Command`:

| Tool / Binary | Local Status | Observed Path / Version | Notes for Phase 1+ |
| :--- | :--- | :--- | :--- |
| `agy` (Antigravity CLI) | 🔎 **Installed** | `C:\Users\NAMISH\AppData\Local\agy\bin\agy.exe` (`v1.4.4`) | Ready for local headless runs (`agy -p`) |
| `claude` (Claude Code CLI) | 🔎 **Installed** | `C:\Users\NAMISH\.local\bin\claude.exe` (`v2.1.227`) | Verified flags via `claude --help` (`-p`, `--bare`, `--output-format stream-json`, `--json-schema`, `--max-budget-usd`) |
| `codex` (OpenAI Codex CLI) | 🔎 **Not on PATH** | Missing | Install via `npm i -g @openai/codex` before Phase 1 |
| `opencode` (OpenCode CLI) | 🔎 **Not on PATH** | Missing | Install before Phase 1/5 (`opencode serve`) |
| `grok` (xAI Grok Build CLI) | 🔎 **Not on PATH** | Missing | Needed for Phase 5 (`@conclave/adapter-grok`) |
| `muse` (Meta Muse Code CLI) | 🔎 **Not on PATH** | Missing | Needed for Phase 5 (`@conclave/adapter-muse` or via `api.meta.ai/v1`) |
| `openclaw` (OpenClaw Gateway) | 🔎 **Not on PATH** | Missing | Needed for Phase 5 messaging gateway integration |
| `paperclipai` (Paperclip CLI) | 🔎 **Not on PATH** | Missing | Onboard / link in Phase 1 (`npx paperclipai`) |
| `node` | 🔎 **Installed** | `C:\Program Files\nodejs\node.exe` (`v24.19.0`) | Matches target Node 24 LTS stack |
| `corepack` / `pnpm` | 🔎 **Corepack Installed** | `C:\Program Files\nodejs\corepack.cmd` (`pnpm` via corepack) | Activate via `corepack enable pnpm` |
| `git` | 🔎 **Installed** | `C:\Program Files\Git\cmd\git.exe` (`v2.51.0`) | Supports `git worktree` and `core.hooksPath` |
| `docker` | 🔎 **Installed** | `C:\Program Files\Docker\Docker\resources\bin\docker.exe` (`v29.4.3`) | Used for hermetic worker & gate sandboxes |

---

## 2. Audit of Paperclip Extension Points (`paperclipai/paperclip`)

Sources:
- ✅ Repository & Docs: `https://github.com/paperclipai/paperclip` · `https://paperclip.ing`
- ✅ Multi-session management architecture: `https://paperclip.ing/blog/manage-multiple-claude-code-codex-sessions/`
- ✅ Shared adapter SDK: `@paperclipai/adapter-utils` (`packages/adapter-utils/src/types.ts`)

### 2.1 What Paperclip Provides Out of the Box
1. **Organizational Control Plane:** Data models and UI for companies, org charts, agent roles, goal hierarchies, ticket/task assignment, per-agent budget caps, approval gates, and activity logs.
2. **Mutable Adapter Registry (`POST /api/adapters`):**
   - Paperclip initializes a mutable adapter registry at server startup and allows dynamic registration of external adapter packages without forking Paperclip:
     ```bash
     curl -X POST http://localhost:3102/api/adapters -d '{"packageName": "@conclave/paperclip-adapter-grok"}'
     curl -X POST http://localhost:3102/api/adapters -d '{"localPath": "n:/codeauthmcp/packages/paperclip-adapters/grok"}'
     ```
3. **Three-Part Adapter Module Contract (`@paperclipai/adapter-utils`):**
   - `server/`: Exports `execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult>`, `test()` (health & environment diagnostics), `parse()`, and `sessionCodec`.
   - `ui/`: Exports `parseStdoutLine(line): TranscriptEntry[]` and `buildConfig()` for Paperclip's React dashboard.
   - `cli/`: Exports `formatEvent()` for `paperclipai run --watch`.
4. **Built-in Adapters:**
   - `claude_local` (Claude Code CLI)
   - `codex_local` (OpenAI Codex CLI)
   - `gemini_local` (Gemini / Antigravity CLI)
   - `opencode_local` (OpenCode CLI/Server)
   - `openclaw` / `openclaw_gateway` (Webhook bridge to OpenClaw messaging gateway at `/hooks`)

### 2.2 Viability Verdict & Architectural Gap Analysis
- **Verdict:** **VIABLE — Build on top of Paperclip without forking.**
- **Critical Gap Identified During Audit:**
  Paperclip's execution model is **heartbeat- and ticket-driven** (waking an individual agent on a schedule or ticket assignment to run inside a worktree). Paperclip **does not natively implement**:
  1. Compilable contract-first generation (`api.openapi.yaml`, `.d.ts` stubs, `ownership.yaml`) or automatic conflict serialization of overlapping file/resource globs.
  2. Synchronous intra-task barriers for deterministic gates followed by cross-family CEGAR critic loops.
  3. Simultaneous $N$-sandbox execution over generated property-based inputs (`Disagreement Map`).
  4. Contextual bandit routing with causal blame attribution or `<1KB` zero-transcript handoff packets on mid-run 429 failovers.
- **How Conclave Bridges This Cleanly:**
  Conclave runs as a **Layer-2 Engineering Brain Daemon + Paperclip Plugin/Adapter Suite** ([ADR-0012](./adr/0012-paperclip-extension-architecture.md)). Paperclip remains the system of record for the org chart, top-level tasks/tickets, monthly/run budget approvals, OpenClaw messaging webhooks, and adapter registry, while Conclave's orchestrator coordinates the contract-first DAG, sandboxed worker attempts, critic verification, and Disagreement Map using Paperclip's REST API (`ctx.authToken`) and adapter primitives.

---

## 3. Verified Provider Technical Specifications

### 3.1 Anthropic Claude Code CLI (`claude` / Paperclip `claude_local`)
- **Official Docs:** ✅ `https://docs.anthropic.com/en/docs/claude-code/cli-usage` · `https://code.claude.com/docs`
- **Local Verification:** 🔎 `claude --help` (`v2.1.227` installed at `C:\Users\NAMISH\.local\bin\claude.exe`)
- **Execution Command:**
  ```bash
  claude -p "<prompt>" \
    --bare \
    --output-format stream-json \
    --json-schema '<json_schema>' \
    --model <configurable_model_slug> \
    --effort <low|medium|high|xhigh|max> \
    --max-budget-usd <task_budget_usd> \
    --no-session-persistence \
    --disallowedTools "Agent,Task" \
    --permission-mode acceptEdits
  ```
- **Key Verified Flags & Behavior:**
  - `--bare`: Skips hooks, LSP, plugin sync, auto-memory, keychain reads, and `CLAUDE.md` auto-discovery (`CLAUDE_CODE_SIMPLE=1`). Forces auth strictly to `ANTHROPIC_API_KEY` (or `apiKeyHelper` via `--settings`) so host OAuth/keychain tokens are never touched inside worker containers.
  - `--output-format stream-json`: Streams NDJSON events (`system`, `assistant`, `stream_event`, `result` containing `usage`, `total_cost_usd`, and `structured_output`).
  - `--disallowedTools "Agent,Task"`: **Crucial for cost control** — disables Claude Code's internal sub-agent spawning so one worker equals one agent process.
  - `--dangerously-skip-permissions`: **Forbidden on host.**

### 3.2 OpenAI Codex CLI (`codex` / Paperclip `codex_local`)
- **Official Docs:** ✅ `https://developers.openai.com/codex/noninteractive`
- **Execution Command:**
  ```bash
  codex exec "<prompt>" \
    --json \
    --sandbox workspace-write \
    --output-schema <schema_path> \
    --ignore-user-config \
    --ignore-rules \
    --ephemeral
  ```
- **Key Verified Flags & Behavior:**
  - `--json`: Emits JSONL events (`thread.started`, `turn.started`, `turn.completed`, `turn.failed`, `item.*`, `error`).
  - `turn.completed.usage`: Reports `{ input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens }`.
  - `--full-auto` was removed upstream; workers use `--sandbox workspace-write` inside the container. `danger-full-access` is strictly forbidden.
  - Auth: `CODEX_API_KEY` injected per process invocation only, never exposed to gate containers.

### 3.3 Google Antigravity CLI (`agy` / Paperclip `gemini_local`) & Gemini API
- **Official Docs:** ✅ `https://antigravity.google/docs/cli/headless` · `https://ai.google.dev/gemini-api/docs`
- **Local Verification:** 🔎 `agy --help` (`v1.4.4` installed at `C:\Users\NAMISH\AppData\Local\agy\bin\agy.exe`)
- **Execution Command:**
  ```bash
  agy -p "<prompt>" \
    --output-format stream-json \
    --json-schema <schema_path> \
    --model <configurable_slug> \
    --effort <low|medium|high> \
    --print-timeout <seconds> \
    --sandbox
  ```
- **Key Verified Flags & Gotchas:**
  - **Soft-deny exit 0 gotcha:** When `agy` soft-denies a tool call due to permissions, it prints a notice to `stderr` and **Still Exits `0`**. The adapter must inspect `stderr` + git diff + deterministic gates rather than trusting exit code `0`.
  - **Auth:** `agy` uses cached interactive OAuth credentials; for containerized/server execution or where API-key auth is required by terms, Conclave uses the **Gemini API adapter (`gemini-api`)** with `GEMINI_API_KEY` (or Vertex AI service account credentials).

### 3.4 OpenCode (`opencode` / Paperclip `opencode_local`)
- **Official Docs:** ✅ `https://opencode.ai/docs/server/`
- **Execution Interface:**
  - Runs as an isolated per-worker HTTP daemon: `opencode serve --port <port> --hostname 127.0.0.1` secured with a per-attempt `OPENCODE_SERVER_PASSWORD`.
  - Exposes OpenAPI 3.1 spec at `GET /doc`, health check at `GET /global/health`, session creation at `POST /session`, execution at `POST /session/:id/prompt_async` + `GET /event` SSE, diff retrieval at `GET /session/:id/diff`, and cancellation at `POST /session/:id/abort`.
  - Used both as a model-agnostic harness (for Anthropic, OpenAI, Gemini, and Meta Muse models) and as a fallback harness when vendor CLIs break compatibility.

### 3.5 Grok Build — xAI (`grok` / New Adapter `@conclave/paperclip-adapter-grok`)
- **Official Docs:** ✅ `https://docs.x.ai` (Grok Build CLI & Agent Client Protocol docs)
- **Execution Interfaces (Supports Both Headless CLI & ACP):**
  1. **Headless CLI Mode (Primary):**
     ```bash
     grok -p "<prompt>" \
       --output-format streaming-json \
       -m <configurable_model_slug_e.g._grok-build> \
       --cwd <worktree_path> \
       --no-auto-update
     ```
     - `--output-format streaming-json`: Streams NDJSON events in real time; final summary event includes `sessionId`, `stopReason`, `usage` (input/output/reasoning tokens), and `cost`.
     - `--output-format json`: Emits a single JSON envelope at completion.
  2. **ACP (Agent Client Protocol) Mode (Alternative):**
     - `grok agent stdio`: Runs Grok as a JSON-RPC 2.0 agent over `stdio` (`session/prompt`, `session/update`).
- **Auth:** API-key authentication via `XAI_API_KEY` and inline `GROK_CONFIG` / `GROK_CONFIG_PATH`.
- **Internal Sub-Agent Fan-Out Control (Non-Negotiable):**
  - Grok Build supports internal multi-agent spawning. To prevent nested cost explosions, `@conclave/paperclip-adapter-grok` injects a strict `GROK_CONFIG` overlay disabling or capping internal sub-agent fanout (`maxSubagents: 0` / single-worker tool whitelist) so Grok Build executes strictly as **1 worker**.

### 3.6 Muse — Meta (`api.meta.ai` & `Muse Code` / New Adapter `@conclave/paperclip-adapter-muse`)
- **Official Docs:** ✅ `https://api.meta.ai/v1` · `https://dev.meta.ai` (Meta Model API & Muse Code docs)
- **Execution Interfaces:**
  1. **Path A — Meta Model API via OpenCode or Direct SDK (Primary, Verified):**
     - Base URL: `https://api.meta.ai/v1`
     - Auth: `MODEL_API_KEY` (Bearer token from Meta Model API dashboard).
     - Supported wire protocols:
       - **OpenAI-compatible Responses API & Chat Completions API** (`https://api.meta.ai/v1/responses`, `/v1/chat/completions`) — recommended by Meta for agentic workflows with reasoning replay.
       - **Anthropic-compatible Messages API** (`https://api.meta.ai/v1/messages`).
     - Configurable Model IDs (never hardcoded): e.g., `muse-spark-1.3`, `muse-wonder-1.0`.
     - Routed cleanly through an isolated `opencode serve` worker configured with `baseURL: "https://api.meta.ai/v1"` and `MODEL_API_KEY`.
  2. **Path B — Muse Code CLI (Secondary, Behind Feature Flag):**
     - Installed via `https://dev.meta.ai/install.sh`.
     - ⚠️ Because `muse` is not installed locally on this machine and its exact CLI flags for disabling internal sub-agent fan-out must be verified against a live binary in Phase 5, **Path A (Meta Model API via OpenCode/Direct)** is the primary Phase 5 implementation, while native `Muse Code` CLI mode is gated on live binary conformance testing in Phase 5.
- **Regional Availability & Contributor Tier Caveat (Must Surface to Users):**
  - Meta's **Geographic Use Policy** restricts `api.meta.ai` and Muse Code to approved jurisdictions and explicitly prohibits VPN/proxy geo-evasion.
  - Meta distinguishes between **Standard Models** (standard API privacy terms) and **Contributor Models** (discounted/harness tiers where prompts/code may be used by Meta for model improvement unless configured otherwise). Conclave defaults to **Standard Model** endpoints and warns the user in pre-run disclosure if a Contributor tier is selected.

### 3.7 OpenClaw (`openclaw` / Paperclip `openclaw_gateway`)
- **Official Docs:** ✅ `https://openclaw.ai/docs` · Paperclip OpenClaw Webhook Adapter docs
- **Role in Conclave:** Human-facing messaging front door (Slack, Discord, Telegram, WhatsApp, Teams via OpenClaw Gateway) for assigning tasks, receiving run summaries, and approving gated actions (deploys, budget increases, tiebreakers).
- **Integration Path:**
  - Uses Paperclip's built-in `openclaw` (`openclaw_gateway`) webhook adapter (`http://localhost:18789/hooks` with shared secret token).
  - **Security Hardening:** All incoming OpenClaw channel messages are treated as **untrusted input**:
    1. Sender identity is checked against a strict cryptographic/channel **Operator Allowlist** before any command is accepted.
    2. Channel text is parsed into strict command intents (`assign_task`, `approve_gate`, `reject_gate`, `abort_run`), never concatenated raw into privileged system prompts.
- **Portable Skills Integration (`SKILL.md`):**
  - OpenClaw natively loads `<workspace>/skills/<slug>/SKILL.md` and `<workspace>/.agents/skills/<slug>/SKILL.md`, matching the exact format emitted by Conclave's **Failure-to-Skill Compiler** ([ADR-0014](./adr/0014-failure-to-skill-compiler.md)).

---

## 4. Provider Terms of Service & Compliance Matrix

Every provider integration must comply with the provider's official Terms of Service. Where programmatic orchestration requires commercial API keys rather than consumer web/OAuth sessions, Conclave enforces API-key authentication.

| Provider / Tool | Official Terms URL | Allowed Auth for Programmatic / Headless Use | Consumer OAuth Scraping / Proxy Allowed? | Code Retention / Training Policy (Commercial API) | Regional & Special Restrictions | Conclave Enforcement Policy |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Anthropic (Claude Code CLI & API)** | ✅ [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) · [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) | `ANTHROPIC_API_KEY` (or AWS Bedrock / GCP Vertex IAM) via `claude -p --bare` | **No.** Extracting session cookies or proxying consumer Claude Pro/Max OAuth tokens to third parties is prohibited. | Commercial API (`ANTHROPIC_API_KEY`): zero training on customer code by default. Consumer plans: subject to consumer terms. | Supported countries list at `anthropic.com/supported-countries`. | Workers run with `--bare` + `ANTHROPIC_API_KEY` (never scraping keychain/OAuth into containers). |
| **OpenAI (Codex CLI & API)** | ✅ [Business Terms](https://openai.com/policies/business-terms/) · [Terms of Use](https://openai.com/policies/terms-of-use/) | `CODEX_API_KEY` / `OPENAI_API_KEY` via `codex exec` | **No.** Automated scraping or unofficial session token extraction violates Terms of Use. | Business/API (`OPENAI_API_KEY`): zero training on API inputs/outputs by default. | Supported countries list at `openai.com/supported-countries`. | Require `CODEX_API_KEY` injected per attempt; never expose key to repo build/test containers. |
| **Google (`agy` Antigravity CLI & Gemini API)** | ✅ [Gemini API Terms](https://ai.google.dev/gemini-api/terms) · [Antigravity Docs](https://antigravity.google/docs/cli/headless) | Local interactive developer machine: `agy` cached login. Automated/container/server: `GEMINI_API_KEY` or Vertex AI. | **No.** Never extract `~/.gemini` OAuth tokens into containers or remote servers. | Paid Gemini API / Vertex AI: zero training on customer code/prompts. Unpaid tier: data may be reviewed by human reviewers. | Unpaid vs. Paid tier terms differ sharply on data logging; EU/UK/CH paid tier required for zero-logging. | Warn user if using unpaid Gemini API key; keep `agy` strictly local-host (`--sandbox`), use `GEMINI_API_KEY` inside containers. |
| **xAI (Grok Build CLI & API)** | ✅ [xAI Enterprise/API Terms](https://x.ai/legal/terms-of-service-enterprise) · [Consumer Terms](https://x.ai/legal/terms-of-service) | `XAI_API_KEY` via `grok -p` or `grok agent stdio` | **No.** Scraping X/Grok web cookies is prohibited. | Enterprise/API (`XAI_API_KEY`): no training on API data by default. | Subject to xAI export controls and regional availability. | Require `XAI_API_KEY`; cap internal sub-agents via `GROK_CONFIG` so 1 worker = 1 agent. |
| **Meta (Muse / Meta Model API & Muse Code)** | ✅ [Meta Model API Terms](https://api.meta.ai) · [Acceptable Use Policy](https://www.llama.com/llama3/use-policy/) | `MODEL_API_KEY` against `https://api.meta.ai/v1` | **No.** Prohibits automated scraping or VPN geo-restriction circumvention. | **Crucial:** *Standard Models* use standard API privacy; *Contributor Models* (and default Coding Harness tiers) permit data use unless switched to Standard. | **Strict geographic gates** enforced by Meta; VPN/proxy bypass is a direct ToS violation. | Default to Standard Model IDs; check regional reachability in `health()`; never proxy or tunnel across regions; surface Contributor warning in pre-run UI. |
| **OpenCode (`opencode`)** | ✅ [OpenCode License (MIT)](https://github.com/sst/opencode) · [Docs](https://opencode.ai/docs/server/) | Local HTTP Basic Auth (`OPENCODE_SERVER_PASSWORD`) + underlying provider API keys | N/A (Open-source local harness) | Local binary; telemetry disabled or local-only; data follows underlying model provider. | None (MIT open-source software). | Spawn one isolated `opencode serve` per worker container with random password. |
| **OpenClaw (`openclaw`)** | ✅ [OpenClaw Docs](https://openclaw.ai/docs) | Webhook token (`hooks.token`) on local/self-hosted gateway | N/A (Self-hosted gateway) | Self-hosted; external chat platforms (Slack/Discord/Telegram) process messages sent to those channels. | Governed by connected messaging platform terms. | Redact secrets before sending diffs/summaries to chat channels; allowlist operator user IDs. |
| **Paperclip (`paperclipai`)** | ✅ [Paperclip Repo (MIT)](https://github.com/paperclipai/paperclip) | Local short-lived JWT (`ctx.authToken`) / local daemon | N/A (Open-source self-hosted control plane) | 100% local/self-hosted Postgres or embedded DB. | None (MIT open-source software). | Integrate via official `@paperclipai/adapter-utils` and REST API without copying proprietary SaaS code. |
