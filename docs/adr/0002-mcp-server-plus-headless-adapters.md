# ADR-0002: Conclave as an MCP Server with Headless Agent Adapters

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
We want Conclave to be accessible seamlessly inside any modern AI-capable IDE (Google Antigravity, Cursor, VS Code, Claude Code).
Some architectures attempt to have an external daemon take over the IDE UI or inject simulated keystrokes. Other approaches try to force all sub-agents to communicate purely via the MCP protocol itself. However, MCP sampling is not yet uniformly supported or capable of deep multi-agent autonomous process driving.

## Decision
1. **Conclave acts as an MCP Server to the IDE:** Conclave implements an official MCP server (spec `2026-07-28`) exposing tools such as `conclave_run_task`, `conclave_status`, `conclave_diff`, and `conclave_approve` to the developer's primary IDE agent.
2. **Conclave drives Workers via Headless Adapters:** Worker agents are launched and managed directly by Conclave using their official non-interactive CLI modes (`codex exec --json`, `agy -p --output-format stream-json`) or local HTTP APIs (`opencode serve`).
3. **Optional Worker-Side MCP:** Workers are optionally provided a minimal worker-scoped MCP server to read contract specifications (`read_contract`) and query dependencies without sharing conversation contexts.

## Consequences
- **Positive:** Maximum compatibility across any MCP client; avoids brittle UI automation; cleanly separates IDE user interaction from worker orchestration.
- **Negative:** Requires maintaining lightweight adapter translation logic for each agent CLI family.
