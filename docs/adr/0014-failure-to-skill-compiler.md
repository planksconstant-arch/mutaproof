# ADR-0014: Scoped, Self-Pruning Failure-to-Skill Compiler

- **Status:** Accepted (Phase 0 — Scheduled for Phase 6)
- **Date:** 2026-10-21
- **Deciders:** Lead Architect, Project Team

## Context
In multi-agent coding runs, agents repeatedly hit the same repository-specific or model-specific pitfalls (e.g., "this monorepo requires `corepack pnpm --filter ...`", "Windows PowerShell breaks `&&` in older shells", "Model X mishandles Prisma decimal serialization"). Existing tools append free-form notes to a single `CLAUDE.md` or `AGENTS.md` file, which rapidly bloats context windows ("context rot") and degrades instruction following across all tasks.

## Decision
1. **Automated Distillation on Escalation:**
   - Whenever a task fails 2 critic rounds, hits a Disagreement Map divergence, or escalates to the Squad Lead / Human, the Squad Lead invokes the **Failure-to-Skill Compiler** after resolution.
   - The compiler distills the root cause into a compact (< 25 lines), structured rule stored at `<workspace>/.agents/skills/<skill-slug>/SKILL.md` (and synced to `<workspace>/skills/` for OpenClaw).
2. **Mandatory Scoped Frontmatter:**
   - Every compiled skill includes YAML frontmatter restricting when it is loaded:
     ```yaml
     ---
     name: prisma-decimal-serialization
     description: Prevent float precision loss when serializing Prisma Decimal fields in API responses
     applies_to_globs: ["packages/api/**/*.ts", "prisma/**"]
     model_families: ["all"]
     source_run_id: "run_01J..."
     created_at: "2026-10-21T23:00:00Z"
     ---
     ```
3. **Cross-Vendor Projection:**
   - Because OpenClaw, Grok Build, Claude Code, and Antigravity CLI all support `SKILL.md` skills (and Codex/OpenCode accept scoped system prompt injections), the adapter layer injects **only the skills whose `applies_to_globs` intersect the task's `ownership.yaml` paths**.
4. **Empirical ROI Tracking & Auto-Pruning:**
   - Conclave tracks `(times_injected, post_injection_failure_rate)` per skill. If a compiled skill does not reduce failure rates on matching tasks over $K$ invocations (default $K=10$), or if the underlying files are deleted, the skill is flagged for archival/pruning so context stays lean.

## Consequences
- **Positive:** Institutionalizes engineering lessons across all model vendors (Claude, Codex, Grok, Muse, `agy`, OpenClaw); prevents context-window pollution via strict glob scoping and ROI pruning.
- **Negative:** Requires secret-scanning and prompt-injection sanitization on compiled skill text before saving to disk so a poisoned error log cannot persist a malicious instruction.
