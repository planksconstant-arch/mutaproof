/**
 * Large-Scale Mined Real Historical OSS Commit Benchmark (`N = 50` REAL Commits, ZERO Synthetic Mutations!)
 * (`bench/run-mined-real-prs-bench.mjs`).
 *
 * Mines 50 real, unmodified historical commits directly from upstream GitHub git logs across
 * 4 iconic OSS repositories spanning Python & Go:
 *   - `pallets/itsdangerous` (Python)
 *   - `pallets/click`        (Python)
 *   - `google/uuid`          (Go)
 *   - `hashicorp/go-version` (Go)
 *
 * Runs strictly frozen Conclave v8.0 (`14BEBF48...`, zero-LLM) completely cold on `--diff HEAD~1`
 * for every mined commit, measuring real-world cold baseline pass rate, real proven findings,
 * noise/silence rate, and p50/p95 wall-clock latency at volume (`N = 50`).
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
const VENV_BIN = path.join(os.homedir(), 'tc', 'mutmut-venv', 'bin');
const PY_BIN = path.join(VENV_BIN, 'python');
const WORK_DIR = path.join(os.tmpdir(), 'conclave-mined-50');

const REPO_SPECS = [
  {
    name: 'itsdangerous',
    slug: 'pallets/itsdangerous',
    url: 'https://github.com/pallets/itsdangerous.git',
    lang: 'python',
    srcFilter: (f) => f.startsWith('src/itsdangerous/') && f.endsWith('.py'),
    testCmd: `${PY_BIN} -m pytest -q tests`,
    targetCount: 15
  },
  {
    name: 'click',
    slug: 'pallets/click',
    url: 'https://github.com/pallets/click.git',
    lang: 'python',
    srcFilter: (f) => f.startsWith('src/click/') && f.endsWith('.py'),
    testCmd: `${PY_BIN} -m pytest -q tests/test_basic.py tests/test_arguments.py`,
    targetCount: 15
  },
  {
    name: 'uuid',
    slug: 'google/uuid',
    url: 'https://github.com/google/uuid.git',
    lang: 'go',
    srcFilter: (f) => f.endsWith('.go') && !f.endsWith('_test.go'),
    testCmd: 'go test -count=1 .',
    targetCount: 10
  },
  {
    name: 'go-version',
    slug: 'hashicorp/go-version',
    url: 'https://github.com/hashicorp/go-version.git',
    lang: 'go',
    srcFilter: (f) => f.endsWith('.go') && !f.endsWith('_test.go'),
    testCmd: 'go test -count=1 .',
    targetCount: 10
  }
];

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V80_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V80_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v8.0 SHA-256: ${sha}`);
  fs.mkdirSync(WORK_DIR, { recursive: true });

  const allResults = [];

  for (const spec of REPO_SPECS) {
    const repoDir = path.join(WORK_DIR, spec.name);
    if (!fs.existsSync(repoDir)) {
      console.log(`Cloning ${spec.slug} (depth 120)...`);
      execFileSync('git', ['clone', '--depth', '120', spec.url, repoDir], { stdio: 'pipe' });
    }
    if (spec.lang === 'python') {
      spawnSync(path.join(VENV_BIN, 'pip'), ['install', '-q', '--no-deps', '-e', repoDir], { stdio: 'pipe' });
    }

    const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
    const logLines = execFileSync('git', ['log', '--no-merges', '--format=%H\t%s', '-n', '100'], {
      cwd: repoDir,
      encoding: 'utf8'
    })
      .trim()
      .split('\n')
      .filter(Boolean);

    const mined = [];
    for (const line of logLines) {
      if (mined.length >= spec.targetCount) break;
      const [hash, ...subjParts] = line.split('\t');
      const subject = subjParts.join('\t').trim();
      // Ensure parent exists (not shallow root)
      const parentCheck = spawnSync('git', ['rev-parse', '--verify', `${hash}~1`], { cwd: repoDir, stdio: 'pipe' });
      if (parentCheck.status !== 0) continue;
      const changed = execFileSync('git', ['diff', '--name-only', `${hash}~1`, hash], { cwd: repoDir, encoding: 'utf8' })
        .trim()
        .split('\n')
        .filter(Boolean);
      const srcFiles = changed.filter(spec.srcFilter);
      if (srcFiles.length === 0 || srcFiles.length > 3) continue;
      mined.push({ hash, shortHash: hash.slice(0, 8), subject, srcFiles });
    }

    console.log(`\n--- ${spec.slug} (${spec.lang}): running ${mined.length} real historical commits ---`);
    try {
      for (const m of mined) {
        execFileSync('git', ['checkout', '-q', '--force', m.hash], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });

        const start = Date.now();
        const proc = spawnSync(
          process.execPath,
          [BUNDLE_PATH, '--diff', 'HEAD~1', '--test', spec.testCmd, '--max-comments', '3', '--concurrency', '1', '--time-budget-ms', '20000'],
          { cwd: repoDir, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }
        );
        const wallMs = Date.now() - start;
        const out = (proc.stdout ?? '').trim();
        const s = out.indexOf('{');
        const e = out.lastIndexOf('}');
        let row;
        if (s >= 0 && e > s) {
          const rep = JSON.parse(out.slice(s, e + 1));
          const bugs = rep.provenProductionBugs ?? [];
          const gaps = rep.provenUncaughtFaults ?? [];
          row = {
            repo: spec.slug,
            lang: spec.lang,
            commit: m.shortHash,
            subject: m.subject.slice(0, 80),
            files: m.srcFiles,
            baselinePassed: Boolean(rep.baselineTestsPassed),
            baselineFailureReason: rep.baselineFailureReason ? String(rep.baselineFailureReason).slice(0, 120) : undefined,
            provenBugsCount: bugs.length,
            provenBugSignatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 120)),
            provenGapsCount: gaps.length,
            verifiedTestsCount: Number(rep.verifiedRegressionTestsCount ?? 0),
            inlineCommentsCount: (rep.githubReview?.comments ?? []).length,
            wallMs
          };
        } else {
          row = {
            repo: spec.slug,
            lang: spec.lang,
            commit: m.shortHash,
            subject: m.subject.slice(0, 80),
            files: m.srcFiles,
            baselinePassed: false,
            baselineFailureReason: `CLI_ERROR exit=${proc.status}`,
            provenBugsCount: 0,
            provenBugSignatures: [],
            provenGapsCount: 0,
            verifiedTestsCount: 0,
            inlineCommentsCount: 0,
            wallMs
          };
        }
        allResults.push(row);
        console.log(
          `  [${String(allResults.length).padStart(2, '0')}] ${row.repo.padEnd(21)} ${row.commit} base=${row.baselinePassed ? 'PASS' : 'FAIL'} ` +
            `bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} verT=${row.verifiedTestsCount} cmts=${row.inlineCommentsCount} (${(row.wallMs / 1000).toFixed(1)}s)`
        );
      }
    } finally {
      execFileSync('git', ['checkout', '-q', '--force', origHead], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
    }
  }

  const passedRows = allResults.filter((r) => r.baselinePassed);
  const latencies = allResults.map((r) => r.wallMs).sort((a, b) => a - b);
  const summary = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: sha,
    totalRealCommits: allResults.length,
    baselinePassedCount: passedRows.length,
    baselinePassRate: Number((passedRows.length / Math.max(1, allResults.length)).toFixed(4)),
    commitsWithProvenBugs: passedRows.filter((r) => r.provenBugsCount > 0).length,
    commitsWithProvenGaps: passedRows.filter((r) => r.provenGapsCount > 0).length,
    commitsWithVerifiedTests: passedRows.filter((r) => r.verifiedTestsCount > 0).length,
    commitsWithInlineComments: passedRows.filter((r) => r.inlineCommentsCount > 0).length,
    silentCleanCommits: passedRows.filter((r) => r.inlineCommentsCount === 0).length,
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      mean: Math.round(latencies.reduce((a, x) => a + x, 0) / Math.max(1, latencies.length)),
      max: latencies[latencies.length - 1] ?? 0
    },
    results: allResults
  };

  const outPath = path.join(ROOT, 'bench', 'mined-50-real-commits-v8-results.json');
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`\nSaved N=${allResults.length} real historical commits benchmark -> ${outPath}`);
  console.log(JSON.stringify({ ...summary, results: undefined }, null, 2));
}

main();
