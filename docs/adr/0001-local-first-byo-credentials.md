# ADR-0001: Local-First Architecture and Bring-Your-Own-Credentials (BYOC)

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
Running multi-agent workflows across commercial AI coding agents (OpenAI Codex, Google Antigravity, Anthropic Claude Code) introduces severe privacy, compliance, and terms-of-service risks if centralized behind a multi-tenant SaaS proxy. Storing or routing consumer credentials across third-party cloud infrastructure exposes developers to credential compromise and subscription termination.

## Decision
Conclave is designed as a **Local-First, Bring-Your-Own-Credentials (BYOC)** application:
1. The orchestrator daemon, MCP server, worktrees, and databases run locally on the developer's machine or on their private dedicated infrastructure.
2. Credentials (API keys, OAuth tokens) remain strictly in local developer configuration (`~/.gemini`, `~/.config`, environment variables) or encrypted local secret stores.
3. There is no hosted multi-tenant Conclave proxy service.

## Consequences
- **Positive:** Zero risk of centralized data breaches; full compliance with corporate data protection policies; developers use their existing subscription quotas and enterprise agreements.
- **Negative:** Developers must have local toolchains installed (Docker, Node.js, agent CLIs); local resource usage (RAM/CPU for containers and worktrees) is higher on developer machines.
