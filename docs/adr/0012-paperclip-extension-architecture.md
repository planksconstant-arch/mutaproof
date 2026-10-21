# ADR-0012: Building Conclave as an Engineering Brain Layer on Top of Paperclip

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Paperclip (`github.com/paperclipai/paperclip`) already provides a mature, open-source self-hosted control plane for AI agent teams: org charts, agent definitions, ticket/task queues, per-agent budget tracking, human approval gates, audit logs, git worktree workspaces, and runtime adapters (`claude_local`, `codex_local`, `gemini_local`, `opencode_local`, `openclaw`). Recreating these control-plane primitives from scratch would duplicate a fast-moving open-source project and waste engineering effort on non-differentiating plumbing.

However, our Phase 0 audit of Paperclip ([PROVIDERS.md §2](../PROVIDERS.md)) showed that Paperclip dispatches agents via asynchronous **heartbeats and tickets**. Paperclip does not provide compilable contract-first planning, automatic file-conflict DAG serialization, cross-family CEGAR critic verification, N-version differential testing (Disagreement Map), or causal-blame contextual bandit routing.

## Decision
1. **Do Not Fork or Recreate Paperclip:** Conclave builds **on top of Paperclip** using Paperclip's official extension surfaces:
   - **`@paperclipai/adapter-utils` (`ServerAdapterModule`):** New agent adapters (`@conclave/paperclip-adapter-grok`, `@conclave/paperclip-adapter-muse`) implement Paperclip's `execute(ctx: AdapterExecutionContext)`, `test()`, `parse()`, `ui/`, and `cli/` contracts and register dynamically via `POST /api/adapters`.
   - **Reuse Existing Paperclip Adapters:** For Claude Code (`claude_local`), Codex (`codex_local`), Gemini/Antigravity (`gemini_local`), OpenCode (`opencode_local`), and OpenClaw (`openclaw`), Conclave delegates process/webhook execution through Paperclip's existing adapter modules wrapped with Conclave's sandbox and fan-out policies.
   - **Control Plane Delegation:** Org chart hierarchy, human approval gates, OpenClaw messaging channels, and top-level budget ledgers are synchronized with Paperclip's REST API using `ctx.authToken`.
2. **Conclave Owns the "Engineering Brain" Inner Loop:**
   - Exposed to the developer's IDE via the **Conclave MCP Server** (`stdio` / Streamable HTTP).
   - Manages the high-frequency synchronous software engineering stages that Paperclip heartbeats cannot express: Contract-First DAG compilation, conflict-free worktree scheduling, deterministic gates, CEGAR critic loops, Disagreement Map differential testing, speculative execution, and the Failure-to-Skill compiler.

## Consequences
- **Positive:** Eliminates months of duplicated control-plane work; inherits Paperclip's UI, org chart, OpenClaw gateway, and built-in adapters; focuses 100% of Conclave code on verifiable engineering quality differentiators.
- **Negative:** Introduces upstream dependency on `@paperclipai/adapter-utils`, mitigated by version pinning and an adapter bridge layer (`toPaperclipServerAdapter`).
