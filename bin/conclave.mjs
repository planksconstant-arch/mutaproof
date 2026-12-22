#!/usr/bin/env node
/**
 * Conclave CLI — Thin router over our two zero-dependency standalone tools:
 *   - `conclave check-diff [args...]`  -> `@conclave/check-diff` (Open-Source ACH Hybrid Diff Engine & 1-Tool MCP Server)
 *   - `conclave mcp-pin [args...]`     -> `@conclave/mcp-pin` (Tiny Zero-Dep MCP Tool-Schema SHA-256 Pinning Proxy)
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawArgs = process.argv.slice(2);
const sub = rawArgs[0];

if (!sub || sub === '--help' || sub === '-h' || sub === 'help') {
  console.log(
    [
      'MutaProof (formerly Conclave) — Verify, Don\'t Opine (Tier-0 $0 CG-AMHR -> Tier-1 Falsifier -> Tier-2 Joint Self-Healer)',
      '',
      'Commands:',
      '  mutaproof init [--preset ...]              Interactive feature-toggle setup wizard (.mutaproof.json, workflow, MCP, agent rules)',
      '  mutaproof demo                             Preview combined CLI animation & live HUD',
      '  mutaproof check-diff [options] [files...]  Tier-0 CG-AMHR + Spec-Contract + Tier-1/Tier-2 verification (--mcp for coding agents)',
      '  mutaproof mcp-pin [options] -- <cmd>       Zero-dependency MCP tool-schema SHA-256 TOFU pinning proxy (stdio & HTTP)',
      '',
      'Run `mutaproof --help` or `mutaproof mcp-pin --help` for full options.'
    ].join('\n')
  );
  process.exit(0);
}

if (sub === 'ci-gate') {
  const lintScript = path.join(root, 'scripts', 'lint.mjs');
  if (fs.existsSync(lintScript)) {
    const lintRes = spawnSync(process.execPath, [lintScript], { stdio: 'inherit', windowsHide: false });
    process.exit(lintRes.status ?? 1);
  }
  process.exit(0);
}

const targetScript =
  sub === 'mcp-pin'
    ? path.join(root, 'packages', 'mcp-pin', 'bin', 'mcp-pin.mjs')
    : fs.existsSync(path.join(root, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs'))
      ? path.join(root, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs')
      : path.join(root, 'packages', 'check-diff', 'dist', 'cli.js');

const forwardArgs = sub === 'check-diff' || sub === 'mcp-pin' ? rawArgs.slice(1) : rawArgs;
const res = spawnSync(process.execPath, [targetScript, ...forwardArgs], {
  stdio: 'inherit',
  windowsHide: false
});
process.exit(res.status ?? 1);
