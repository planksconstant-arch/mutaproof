# Provider interfaces (verified 2026-10-21)

Rule: use only official, documented interfaces. Every flag below was read from the source
URL on the date shown. Adapters must cite these URLs in code comments, and must re-verify on
version bumps (see [ADR-0010](./adr/0010-adapter-version-pinning.md)).

Legend: ✅ verified from official docs · 🔎 verified locally on this machine · ⚠️ unverified / open question

---

## Local machine inventory (2026-10-21)

| Tool | Status |
|---|---|
| `agy` (Antigravity CLI) | 🔎 installed, v1.4.4 |
| `claude` (Claude Code) | 🔎 installed, v2.1.227. **You didn't list it as available.** No adapter planned until you confirm you have an account |
| `codex` | 🔎 **not on PATH**. You said you have Codex/OpenAI access. It must be installed before Phase 1 |
| `opencode` | 🔎 **not on PATH**. Must be installed before Phase 1 |
| `gemini` (Gemini CLI) | 🔎 not installed. Not needed: Gemini CLI was replaced by Antigravity CLI for unpaid and Google One users on 2026-06-18 ✅ [geminicli.com/docs/cli/headless](https://geminicli.com/docs/cli/headless/) banner |
| `node` | 🔎 v24.19.0 |
| `pnpm` | 🔎 not on PATH. Will enable through corepack |
| `git` | 🔎 2.51.0 |
| `docker` | 🔎 29.4.3 |

---

## 1. Antigravity CLI (`agy`): adapter `agy`

Source: ✅ https://antigravity.google/docs/cli/headless · 🔎 `agy --help` (v1.4.4)

| Need | Interface |
|---|---|
| Run one task | `agy -p "<prompt>"` (aliases `--print`, `--prompt`) |
| Machine-readable output | `--output-format json` (single envelope) or `stream-json` (NDJSON: `init`, `step_update`*, `result`) |
| Structured final answer | `--json-schema <string or path>` → `structured_output` field |
| Multi-turn driven session | `--input-format stream-json` + `--output-format stream-json` (one NDJSON message per line on stdin) |
| Model / effort / agent | `--model <slug>` (list with `agy models`), `--effort low/medium/high/...`, `--agent <name>` |
| Timeout | `--print-timeout` (default 5m; `0` waits indefinitely). **We always set it explicitly** |
| Usage reporting | `usage.{input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens}` in the result |
| Status values | `SUCCESS, ERROR, CANCELED, INTERRUPTED, SIGINT, INVALID, WAITING, RUNNING` |
| Sandbox | `--sandbox` (terminal restrictions) |
| Permissions | `permissions.allow` rules in `~/.gemini/antigravity-cli/settings.json`, e.g. `command(regex:npm run (build\|lint\|test))`, `write_file(src/)` |
| Cancel | Process signal (SIGINT → status `SIGINT`) |
| Auth | **Cached credentials from a prior interactive `agy` login.** Unauthenticated headless runs exit with `authentication required` |

**Gotchas that change the design:**
1. **Soft-deny exits 0.** A tool call that needs approval it can't get is soft-denied: the
   run continues, **exits 0**, and prints a notice to stderr. So the adapter must parse
   stderr for soft-deny notices, and the attempt is judged by the *diff + gates*, never by
   exit code or `status: SUCCESS`.
2. **Unknown `--model` fails loudly** (exit 1, `status: ERROR`). Good for pinning.
3. Model slugs listed in the docs include `gemini-4-argon-high`, `gemini-4-argon-medium`,
   and `gemini-3.8-flash-*`. The docs banner says Gemini 4 Argon is available on **Google AI
   Pro and Ultra**. ⚠️ Your plan tier decides whether Argon is selectable; the adapter
   reads `agy models` at startup rather than assuming.
4. ⚠️ **Terms question:** a third-party search summary claimed Google restricts bridging
   personal OAuth CLI sessions onto remote servers as backend proxies. **I could not verify
   this from an official page.** Until it's checked against https://antigravity.google/terms,
   the `agy` adapter is **local-mode only**, and hosted/server mode uses the Gemini API with an API key.

## 2. OpenAI Codex CLI: adapter `codex`

Source: ✅ https://developers.openai.com/codex/noninteractive (canonical: learn.chatgpt.com/docs/non-interactive-mode)

| Need | Interface |
|---|---|
| Run one task | `codex exec "<prompt>"`, or `codex exec -` to read the prompt from stdin |
| Machine-readable output | `--json` → JSONL events: `thread.started`, `turn.started`, `turn.completed`, `turn.failed`, `item.*`, `error` |
| Structured final answer | `--output-schema <schema.json>` and `-o/--output-last-message <path>` |
| Write permission | Default sandbox is **read-only**. Workers use `--sandbox workspace-write`. `danger-full-access` is **forbidden** in Conclave |
| Removed flag | `--full-auto` is **no longer supported** (use `--sandbox workspace-write` or `--approve-for-me`) |
| Isolation from user config | `--ignore-user-config`, `--ignore-rules`, `--ephemeral` (no session files) |
| Resume | `codex exec resume <SESSION_ID>` or `--last` |
| Usage reporting | `turn.completed.usage.{input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens}` |
| Auth | `CODEX_API_KEY` set **only for that invocation**. The docs explicitly warn against job-level env vars when untrusted code runs in the same environment |
| Constraint | Must run inside a git repo (`--skip-git-repo-check` to override; we don't, because worktrees are git repos) |
| Cancel | Process signal |

**Design impact:** the docs' own warning matches our threat model. The repo's build and test
scripts must not see `CODEX_API_KEY`. So **gates run in a separate container from the
adapter process**, and the adapter container has no repo lifecycle scripts executed in it.

## 3. OpenCode: adapter `opencode`

Source: ✅ https://opencode.ai/docs/server/ (last updated 2026-10-20)

| Need | Interface |
|---|---|
| Server | `opencode serve --port <n> --hostname 127.0.0.1` (default `127.0.0.1:4096`) |
| Auth | `OPENCODE_SERVER_PASSWORD` (HTTP basic; username `opencode` or `OPENCODE_SERVER_USERNAME`). **Always set; random per worker** |
| Spec | OpenAPI 3.1 at `GET /doc`. We generate the client from it at build time |
| Health | `GET /global/health` → `{ healthy, version }` |
| Create session | `POST /session` `{ parentID?, title? }` |
| Run a prompt | `POST /session/:id/message` (waits) or `POST /session/:id/prompt_async` (204) + `GET /event` SSE |
| Model per message | body `model`, `agent`, `system`, `tools`, `parts` |
| Diff | `GET /session/:id/diff` → `FileDiff[]` |
| Cancel | `POST /session/:id/abort` |
| Permissions | `POST /session/:id/permissions/:permissionID` `{ response, remember? }`. The adapter answers by **policy**, never by forwarding the decision to an LLM |
| Providers | `GET /provider` (`connected[]`), `PUT /auth/:id` to set credentials |
| Non-server mode | `opencode run --format json` (alternative; the server is preferred because MCP init isn't paid per run) |

**Design impact:** OpenCode is model-agnostic, so it's how we get a **second harness** for
either family, and later Anthropic or others, without new adapters. One `opencode serve`
per worker container. Do not share a server across attempts, since sessions share a working directory.

## 4. Gemini API (direct): adapter `gemini-api`

Used for **non-agentic** calls (planner drafts, critic reasoning, handoff summarization)
and as the hosted-mode replacement for `agy`. Auth: `GEMINI_API_KEY` from Google AI Studio.
⚠️ Endpoint and model names to be re-verified from https://ai.google.dev/ docs at Phase 1 implementation time.

## 5. MCP (IDE-facing)

Source: ✅ https://modelcontextprotocol.io/specification/2026-07-28 (current "latest" as of 2026-10-21)

- Conclave implements an **MCP server** with the official TypeScript SDK.
- Transports: `stdio` (default, launched by the IDE) and Streamable HTTP (for remote monitor/IDE).
- Antigravity reads MCP servers from its MCP config ✅ (antigravity.google/docs/mcp). `agy mcp add` also exists 🔎.

## 6. Not supported (yet)

| Tool | Reason |
|---|---|
| Claude Code | Installed but not confirmed as available to you. A headless adapter is straightforward once confirmed (re-verify its docs then) |
| Grok bots, "dots", "Muse" | No official programmatic interface verified. Marked **unsupported** until one is found |
| Paperclip, OpenClaw | Phase 5. Adapters behind interfaces; the core runs without them |
