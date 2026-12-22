#!/usr/bin/env node
/**
 * Bundles `@conclave/check-diff` into a single, 100% self-contained zero-dependency executable
 * (`packages/check-diff/dist/conclave-diff.cjs`) using the locally installed `esbuild` binary
 * so `npx @conclave/check-diff` runs anywhere outside this repository with ZERO npm dependencies.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findEsbuildBin() {
  const pnpmDir = path.join(root, 'node_modules', '.pnpm');
  const entries = fs.readdirSync(pnpmDir).filter((e) => e.startsWith('@esbuild+'));
  const binName = process.platform === 'win32' ? 'esbuild.exe' : 'esbuild';
  for (const e of entries) {
    const pkgSub = e.slice(0, e.lastIndexOf('@')).replace('+', path.sep);
    const candidates = [
      path.join(pnpmDir, e, 'node_modules', pkgSub, 'bin', binName),
      path.join(pnpmDir, e, 'node_modules', pkgSub, binName)
    ];
    for (const full of candidates) {
      if (fs.existsSync(full)) return full;
    }
  }
  throw new Error('Could not locate esbuild binary inside node_modules/.pnpm');
}

const esbuildBin = findEsbuildBin();
const entry = path.join(root, 'packages', 'check-diff', 'dist', 'cli.js');
const outFile = path.join(root, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');

if (!fs.existsSync(entry)) {
  throw new Error('Missing packages/check-diff/dist/cli.js — run `node scripts/run-all.mjs build` first.');
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });

execFileSync(
  esbuildBin,
  [
    entry,
    '--bundle',
    '--platform=node',
    '--target=node22',
    '--format=cjs',
    '--minify',
    '--banner:js=#!/usr/bin/env node',
    `--outfile=${outFile}`
  ],
  { cwd: root, stdio: 'inherit' }
);

const stat = fs.statSync(outFile);
console.log(
  `Bundled self-contained @conclave/check-diff -> ${path.relative(root, outFile)} (${(stat.size / 1024).toFixed(1)} kB, 0 runtime deps)`
);
