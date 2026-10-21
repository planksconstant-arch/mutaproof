# ADR-0005: Sandboxing Strategy — Git Worktrees, Container Isolation, and Host Antigravity Policy

- **Status:** Accepted (Phase 0)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
When several agents write code simultaneously to the same repository, they cannot share a single working directory without causing file collisions, race conditions, and corrupted builds. Furthermore, agent-generated scripts and compilation tools must not execute arbitrarily on the host system without containment. Finally, `agy` (Antigravity CLI) authenticates via cached interactive user OAuth tokens stored in the user profile, making full containerization complex without credential exposure.

## Decision
1. **Per-Attempt Git Worktrees:** Each worker attempt runs in a dedicated ephemeral git worktree branched at `conclave/<run>/<task>/<attempt>`.
2. **Git Hook Disabling:** Every worktree is configured with `core.hooksPath` pointing to an empty, non-writable path to prevent untrusted repository scripts from triggering automatic host execution during git operations.
3. **Container Sandboxing (Default):**
   - Codex, OpenCode, and compiler/test gates run in ephemeral Docker containers with read-only root filesystems, unprivileged users, and default-deny egress network policies.
4. **Antigravity CLI (`agy`) Local Exception:**
   - In local developer mode, `agy` runs directly on the host targeting the sandboxed worktree, constrained by `--sandbox` and explicit granular `permissions.allow` rules in settings. `--dangerously-skip-permissions` is strictly forbidden.
   - Any compiler/test gate execution triggered by `agy` artifacts is transferred to a container before running.

## Consequences
- **Positive:** Complete isolation between concurrent workers; prevents repository contamination; safely accommodates `agy`'s host OAuth token design without copying tokens into containers.
- **Negative:** `agy` runs with slightly weaker isolation on the host than fully containerized agents; Docker is required for hermetic gate runs.
