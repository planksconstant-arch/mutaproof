/**
 * Strictly Frozen Conclave v8.0 Enterprise 10,000-File Monorepo Scale Benchmark
 * (`bench/run-monorepo-scale-bench.ts`).
 *
 * Generates a realistic 100-package × 100-file = 10,000-file enterprise monorepo (`packages/pkg-001`..`pkg-100`),
 * benchmarks naive full-tree copy overhead vs. Frozen Conclave v8.0's Multi-Depth Sparse Overlay Mirror
 * (end-to-end differential bug catching + clean refactor silence on touched packages).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V80_FROZEN_SHA256 = '14BEBF4809DC7F1F8F4E9B7AAE7A970B39A11FAC98CD4ED1AD7834BE0A410BBD';

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V80_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V80_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v8.0 SHA-256: ${sha}`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-v8-10k-monorepo-'));
  const naiveCopyDst = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-v8-naive-copy-'));
  try {
    console.log('Generating 100-package x 100-file = 10,000-file enterprise monorepo...');
    const genStart = Date.now();
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'enterprise-monorepo', type: 'module', workspaces: ['packages/*'] }));

    const PACKAGES = 100;
    const FILES_PER_PKG = 100;
    let totalFiles = 1;
    for (let p = 1; p <= PACKAGES; p++) {
      const pkgName = `pkg-${String(p).padStart(3, '0')}`;
      const srcDir = path.join(tmp, 'packages', pkgName, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      for (let f = 1; f <= FILES_PER_PKG; f++) {
        const fname = f === 1 ? 'index.mjs' : `mod_${String(f).padStart(3, '0')}.mjs`;
        fs.writeFileSync(
          path.join(srcDir, fname),
          `export function compute_${p}_${f}(input) {\n  if (typeof input !== 'string') return '';\n  return input.trim().toLowerCase();\n}\n`
        );
        totalFiles++;
      }
    }

    // Add unit tests for the 2 touched packages
    const t42Dir = path.join(tmp, 'packages', 'pkg-042', 'test');
    fs.mkdirSync(t42Dir, { recursive: true });
    fs.writeFileSync(
      path.join(t42Dir, 'index.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { compute_42_1 } from '../src/index.mjs';\ntest('pkg-042 ok', () => assert.equal(compute_42_1('  OK  '), 'ok'));\n`
    );
    const t77Dir = path.join(tmp, 'packages', 'pkg-077', 'test');
    fs.mkdirSync(t77Dir, { recursive: true });
    fs.writeFileSync(
      path.join(t77Dir, 'index.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { compute_77_1 } from '../src/index.mjs';\ntest('pkg-077 ok', () => assert.equal(compute_77_1('  HI  '), 'hi'));\n`
    );
    totalFiles += 2;
    console.log(`Generated ${totalFiles} files across ${PACKAGES} packages in ${((Date.now() - genStart) / 1000).toFixed(1)}s`);

    // Measure naive full-tree recursive copy baseline (single worker)
    const naiveStart = Date.now();
    fs.cpSync(path.join(tmp, 'packages'), path.join(naiveCopyDst, 'packages'), { recursive: true });
    const naiveFullCopyMs = Date.now() - naiveStart;
    console.log(`Naive full-tree 10k-file copy baseline (1 worker, NO tests): ${(naiveFullCopyMs / 1000).toFixed(2)}s`);

    // Initialize git baseline
    execFileSync('git', ['init'], { cwd: tmp, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: tmp, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['config', 'user.email', 'eval@conclave.dev'], { cwd: tmp, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['config', 'user.name', 'Conclave Eval'], { cwd: tmp, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['commit', '-q', '-m', 'base-10k'], { cwd: tmp, stdio: 'ignore', windowsHide: true });

    const runCase = (id: string, category: 'BUGGY' | 'CLEAN', fileRel: string, content: string, testFile: string) => {
      execFileSync('git', ['checkout', '--', '.'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      fs.writeFileSync(path.join(tmp, fileRel), content, 'utf8');
      const start = Date.now();
      const proc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', `"${process.execPath}" --test ${testFile}`, '--concurrency', '1'],
        { cwd: tmp, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
      );
      const wallMs = Date.now() - start;
      const out = (proc.stdout ?? '').trim();
      const s = out.indexOf('{');
      const e = out.lastIndexOf('}');
      if (s < 0 || e <= s) throw new Error(`Failed ${id}: exit=${proc.status} stderr=${(proc.stderr ?? '').slice(0, 300)}`);
      const rep = JSON.parse(out.slice(s, e + 1));
      const row = {
        id,
        category,
        fileRel,
        baselinePassed: Boolean(rep.baselineTestsPassed),
        provenBugsCount: (rep.provenProductionBugs ?? []).length,
        provenBugSignatures: (rep.provenProductionBugs ?? []).map((b: { errorSignature?: string }) => String(b.errorSignature ?? '').slice(0, 120)),
        provenGapsCount: (rep.provenUncaughtFaults ?? []).length,
        inlineCommentsCount: (rep.githubReview?.comments ?? []).length,
        engineDurationMs: Number(rep.totalDurationMs ?? wallMs),
        wallMs
      };
      console.log(
        `  ${row.id.padEnd(14)} [${row.category.padEnd(5)}] base=${row.baselinePassed ? 'PASS' : 'FAIL'} ` +
          `bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} comments=${row.inlineCommentsCount} (${(row.wallMs / 1000).toFixed(2)}s)`
      );
      if (row.provenBugSignatures.length > 0) console.log(`      sig: ${row.provenBugSignatures.join(' | ')}`);
      return row;
    };

    console.log('\n=== FROZEN v8.0 ON 10,003-FILE / 100-PACKAGE ENTERPRISE MONOREPO ===');
    const results = [
      runCase(
        'mono-bug-1',
        'BUGGY',
        'packages/pkg-042/src/index.mjs',
        "export function compute_42_1(input) {\n  if (typeof input !== 'string') return '';\n  if (input.length === 0) return input[0].toLowerCase();\n  return input.trim().toLowerCase();\n}\n",
        'packages/pkg-042/test/index.test.mjs'
      ),
      runCase(
        'mono-clean-1',
        'CLEAN',
        'packages/pkg-077/src/index.mjs',
        "export function compute_77_1(input) {\n  if (typeof input !== 'string') return '';\n  const trimmed = input.trim();\n  return trimmed.toLowerCase();\n}\n",
        'packages/pkg-077/test/index.test.mjs'
      )
    ];

    const outPath = path.join(ROOT, 'bench', 'monorepo-10k-v8-results.json');
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          frozenBundleSha256: sha,
          packagesCount: PACKAGES,
          totalFiles,
          naiveFullCopyMs,
          conclaveMeanWallMs: Math.round(results.reduce((a, r) => a + r.wallMs, 0) / results.length),
          speedupVsNaiveCopyAlone: Number((naiveFullCopyMs / Math.max(1, results.reduce((a, r) => a + r.wallMs, 0) / results.length)).toFixed(2)),
          results
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
    console.log(`\nSaved 10k-file monorepo benchmark -> ${outPath}`);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
    try { fs.rmSync(naiveCopyDst, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
  }
}

main();
