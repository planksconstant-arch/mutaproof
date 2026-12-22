#!/usr/bin/env node
/**
 * MutaProof CLI entrypoint (`node bin/mutaproof.mjs [command] [options]`).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawArgs = process.argv.slice(2);
const sub = rawArgs[0];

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
