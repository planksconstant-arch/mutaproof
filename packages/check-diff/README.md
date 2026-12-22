# `mutaproof` — MutaProof ("Verify, Don't Opine")

**Zero-runtime-dependency PR verification & closed-loop self-healing engine** *(formerly Conclave)*:

- **Tier-0 (`$0.0000` API cost, zero LLM):** Coverage-Guided Structural AST-Modulo-Refactoring Hunk Revert (`CG-AMHR`), 6-language diff-scoped mutation (Python, TS/JS, Go, Rust, Ruby, Java), POSIX `os.fork()` CoW warm isolation, syscall-free async Python coverage, source-mapped Jest/V8 coverage, active differential crash fuzzer, and a prompt-injection-safe Zero-LLM Executable Spec-Contract Oracle (`--intent` / doctests / JSDoc).
- **Tier-1 (Opt-in `--adversarial-falsify`):** Execution-Guided 3-Gate Adversarial Spec-Falsification with Gate-3C intentional-change filtering — emits **only mechanically executed failing counterexample tests** (`T_adv`), never speculative text opinions.
- **Tier-2 (Opt-in `--self-heal`):** Joint Multi-Counterexample Closed-Loop Verified Self-Healer — synthesizes one minimal surgical patch satisfying **all** proven Tier-1 counterexamples (`T_adv_1 ... T_adv_k`) AND 100% of existing repository tests simultaneously, with atomic transactional rollback if any check fails.
- **Enterprise & Supply-Chain Ready:** `--air-gapped` egress enforcement, OASIS SARIF 2.1.0, CI-only Ed25519 `in-toto` Statement v1 attestations, interactive feature-toggle CLI (`mutaproof init`), standalone GitHub Action (`action.yml`), and 1-tool MCP server (`mutaproof --mcp`).

## 10-Second Quick Start

```bash
# 1. Interactive arrow-key feature-toggle installer (writes .mutaproof.json, GitHub Actions, .mcp.json, AGENTS.md)
npx mutaproof init

# 2. Preview combined CLI animation + live telemetry HUD + verdict card
npx mutaproof demo

# 3. Zero-config, Zero-LLM ($0.0000) PR verification
npx mutaproof --diff HEAD~1 --markdown

# 4. Toggle features non-interactively
npx mutaproof config --disable activeFuzzer --enable selfHeal
```

## GitHub Actions (1-Line Drop-In)

```yaml
- uses: planksconstant-arch/mutaproof@v1
  with:
    coverage-mode: auto
    sarif: mutaproof.sarif
```

## Coding-Agent MCP Server (Claude Code / Cursor / Antigravity)

`npx mutaproof init` automatically writes `.mcp.json` (plus pre-commit/PR agent rules in `AGENTS.md` and `.cursor/rules/mutaproof-pre-pr.mdc`):

```json
{
  "mcpServers": {
    "mutaproof": {
      "command": "npx",
      "args": ["-y", "mutaproof", "--mcp", "--workspace", "."]
    }
  }
}
```

> Backward compatibility: the legacy binary alias `conclave-diff` and `.conclave.json` configs remain 100% supported.
