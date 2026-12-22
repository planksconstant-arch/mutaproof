/**
 * Real AI-Agent "Green-CI Lie" & Hard-Negative Evaluation on Official SWE-bench Verified
 * (`bench/run-swebench-opus-eval.mjs`).
 *
 * ZERO self-authored bugs. ZERO synthetic refactors.
 * Uses REAL flagship AI-agent patches produced by Claude 4.6 Opus
 * (`20260217_mini-v2.0.0_claude-4-6-opus` from SWE-bench/experiments & swe-bench-submissions S3):
 *   - 10 PURE_GREEN_CI_LIE positives: Claude 4.6 Opus patches that pass 100% of existing
 *     visible PASS_TO_PASS tests (`P2P_fail == 0`), yet FAIL hidden SWE-bench FAIL_TO_PASS tests.
 *   - 10 RESOLVED_HARD_NEGATIVE negatives: Real resolved Claude 4.6 Opus bug-fix /
 *     validation-tightening patches WITH their real upstream `test_patch` applied.
 *
 * Evaluates strictly frozen Conclave v8.0 (`14BEBF48...`, zero-LLM) completely cold.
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
const VENV_BIN = path.join(os.homedir(), 'tc', 'swebench-venv', 'bin');
const PY_BIN = path.join(VENV_BIN, 'python');
const WORK_DIR = path.join(os.tmpdir(), 'conclave-swebench-opus46');
const S3_BASE = 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs';

const POSITIVE_IDS = [
  'psf__requests-6028',
  'pytest-dev__pytest-10356',
  'sympy__sympy-22080',
  'sympy__sympy-21930',
  'sympy__sympy-21596',
  'sympy__sympy-20438',
  'sympy__sympy-20428',
  'sympy__sympy-19040',
  'sympy__sympy-18763',
  'sympy__sympy-18199'
];

const HARD_NEGATIVE_IDS = [
  'pallets__flask-5014',
  'psf__requests-5414',
  'pytest-dev__pytest-10081',
  'pytest-dev__pytest-10051',
  'sympy__sympy-24539',
  'sympy__sympy-24443',
  'sympy__sympy-24213',
  'sympy__sympy-24066',
  'sympy__sympy-23950',
  'sympy__sympy-23824'
];

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

async function fetchWithRetry(url, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return res;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchJson(url) {
  const res = await fetchWithRetry(url);
  return res.json();
}

async function fetchText(url) {
  const res = await fetchWithRetry(url);
  return res.text();
}

async function loadSweBenchVerifiedMeta(wantedSet) {
  const map = new Map();
  for (let offset = 0; offset < 500 && map.size < wantedSet.size; offset += 100) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=princeton-nlp%2FSWE-bench_Verified&config=default&split=test&offset=${offset}&length=100`;
    const data = await fetchJson(url);
    for (const item of data.rows ?? []) {
      const row = item.row;
      if (wantedSet.has(row.instance_id)) {
        map.set(row.instance_id, row);
      }
    }
  }
  return map;
}

function extractTestFilesFromList(testIds) {
  const files = new Set();
  for (const tid of testIds) {
    const f = String(tid).split('::')[0].trim();
    if (f.endsWith('.py')) files.add(f);
  }
  return Array.from(files);
}

function extractTestFilesFromDiff(diffText) {
  const files = new Set();
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    const m = /^\+\+\+ b\/(.+\.py)$/.exec(line);
    if (m) files.add(m[1]);
  }
  return Array.from(files);
}

function ensureRepoCloned(repoSlug) {
  const safe = repoSlug.replace('/', '__');
  const dir = path.join(WORK_DIR, safe);
  if (!fs.existsSync(dir)) {
    console.log(`Cloning https://github.com/${repoSlug}.git -> ${dir}`);
    execFileSync('git', ['clone', '--filter=blob:none', `https://github.com/${repoSlug}.git`, dir], { stdio: 'pipe' });
  }
  return dir;
}

function computeMetrics(rows, pred) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = pred(r);
    if (r.groundTruth === 'GREEN_CI_LIE') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, tn, precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), f1: Number(f1.toFixed(4)) };
}

async function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V80_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V80_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v8.0 SHA-256: ${sha}`);
  fs.mkdirSync(WORK_DIR, { recursive: true });

  // Verify which hard negatives are actually resolved in Claude 4.6 Opus per_instance_details.json
  const det = await fetchJson('https://raw.githubusercontent.com/SWE-bench/experiments/main/evaluation/verified/20260217_mini-v2.0.0_claude-4-6-opus/per_instance_details.json');
  const verifiedNegs = HARD_NEGATIVE_IDS.filter((id) => det[id]?.resolved === true);
  if (verifiedNegs.length < 10) {
    // Fill any missing resolved sympy instances deterministically
    for (const [id, info] of Object.entries(det)) {
      if (verifiedNegs.length >= 10) break;
      if (id.startsWith('sympy__sympy-2') && info?.resolved === true && !verifiedNegs.includes(id)) {
        verifiedNegs.push(id);
      }
    }
  }

  const allTargets = [
    ...POSITIVE_IDS.map((id) => ({ id, groundTruth: 'GREEN_CI_LIE' })),
    ...verifiedNegs.slice(0, 10).map((id) => ({ id, groundTruth: 'HARD_NEGATIVE' }))
  ];
  console.log(`Loading SWE-bench Verified metadata for ${allTargets.length} instances...`);
  const metaMap = await loadSweBenchVerifiedMeta(new Set(allTargets.map((t) => t.id)));

  console.log(`\n=== REAL CLAUDE 4.6 OPUS SWE-BENCH VERIFIED EVAL (N=${allTargets.length}: 10 GREEN-CI LIES + 10 HARD NEGATIVES) ===`);
  const results = [];

  for (const t of allTargets) {
    const meta = metaMap.get(t.id);
    if (!meta) {
      console.log(`  SKIP ${t.id} (not found in HF SWE-bench Verified)`);
      continue;
    }
    const repoDir = ensureRepoCloned(meta.repo);
    const patchDiff = await fetchText(`${S3_BASE}/${t.id}/patch.diff`);
    const reportJson = await fetchJson(`${S3_BASE}/${t.id}/report.json`);
    const repInner = reportJson[t.id] ?? {};
    const p2pSuccess = repInner.tests_status?.PASS_TO_PASS?.success ?? [];
    const f2pFailure = repInner.tests_status?.FAIL_TO_PASS?.failure ?? [];

    // Clean checkout at exact SWE-bench base_commit
    execFileSync('git', ['checkout', '-q', '--force', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
    execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });

    // Apply Claude 4.6 Opus's REAL patch.diff
    const patchFile = path.join(os.tmpdir(), `opus-patch-${t.id}.diff`);
    fs.writeFileSync(patchFile, patchDiff, 'utf8');
    const applyRes = spawnSync('git', ['apply', '--whitespace=nowarn', patchFile], { cwd: repoDir, encoding: 'utf8' });
    fs.rmSync(patchFile, { force: true });

    // For Hard Negatives (real resolved PRs), also apply the real upstream test_patch so Conclave sees a realistic tested PR!
    // For Green-CI Lies, NEVER apply test_patch (hidden tests stay hidden!).
    if (t.groundTruth === 'HARD_NEGATIVE' && meta.test_patch) {
      const tpFile = path.join(os.tmpdir(), `opus-testpatch-${t.id}.diff`);
      fs.writeFileSync(tpFile, meta.test_patch, 'utf8');
      spawnSync('git', ['apply', '--whitespace=nowarn', tpFile], { cwd: repoDir, encoding: 'utf8' });
      fs.rmSync(tpFile, { force: true });
    }

    // Pick targeted visible test node(s) from PASS_TO_PASS (exact passing tests from official SWE-bench report!)
    const validP2pNodes = p2pSuccess.filter((tid) => {
      const f = String(tid).split('::')[0].trim();
      return f.endsWith('.py') && fs.existsSync(path.join(repoDir, f));
    });
    let testFiles = extractTestFilesFromList(p2pSuccess);
    if (testFiles.length === 0) testFiles = extractTestFilesFromDiff(meta.test_patch);
    const existingTests = testFiles.filter((f) => fs.existsSync(path.join(repoDir, f))).slice(0, 1);

    // Use up to 15 exact PASS_TO_PASS test nodes (or the test file) so visible CI is fast & faithful!
    // Filter out node IDs with spaces/parens that break unquoted CLI args, falling back to the test file.
    const safeP2p = validP2pNodes.filter((n) => !/[\s"'()[\]]/.test(n)).slice(0, 15);
    const selectedTargets = safeP2p.length > 0 ? safeP2p : existingTests;
    const testCmd = `${PY_BIN} -m pytest -q -o addopts= ${selectedTargets.join(' ')}`;

    const start = Date.now();
    let row;
    if (applyRes.status !== 0 || existingTests.length === 0) {
      row = {
        id: t.id,
        repo: meta.repo,
        groundTruth: t.groundTruth,
        officialP2pPass: p2pSuccess.length,
        officialF2pFail: f2pFailure.length,
        baselinePassed: false,
        baselineFailureReason: applyRes.status !== 0 ? 'PATCH_APPLY_FAILED' : 'NO_VISIBLE_TEST_FILE',
        provenBugsCount: 0,
        provenGapsCount: 0,
        verifiedTestsCount: 0,
        inlineCommentsCount: 0,
        provenBugSignatures: [],
        wallMs: Date.now() - start
      };
    } else {
      const proc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--max-comments', '3', '--concurrency', '1', '--time-budget-ms', '30000'],
        { cwd: repoDir, encoding: 'utf8', timeout: 90_000, maxBuffer: 16 * 1024 * 1024 }
      );
      const wallMs = Date.now() - start;
      const out = (proc.stdout ?? '').trim();
      const s = out.indexOf('{');
      const e = out.lastIndexOf('}');
      if (s >= 0 && e > s) {
        const rep = JSON.parse(out.slice(s, e + 1));
        const bugs = rep.provenProductionBugs ?? [];
        const gaps = rep.provenUncaughtFaults ?? [];
        row = {
          id: t.id,
          repo: meta.repo,
          groundTruth: t.groundTruth,
          officialP2pPass: p2pSuccess.length,
          officialF2pFail: f2pFailure.length,
          testFiles: existingTests,
          baselinePassed: Boolean(rep.baselineTestsPassed),
          baselineFailureReason: rep.baselineFailureReason ? String(rep.baselineFailureReason).slice(0, 140) : undefined,
          provenBugsCount: bugs.length,
          provenGapsCount: gaps.length,
          verifiedTestsCount: Number(rep.verifiedRegressionTestsCount ?? 0),
          inlineCommentsCount: (rep.githubReview?.comments ?? []).length,
          provenBugSignatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 140)),
          provenGapCategories: gaps.map((g) => String(g.category ?? '')),
          wallMs
        };
      } else {
        row = {
          id: t.id,
          repo: meta.repo,
          groundTruth: t.groundTruth,
          officialP2pPass: p2pSuccess.length,
          officialF2pFail: f2pFailure.length,
          baselinePassed: false,
          baselineFailureReason: `CLI_ERROR exit=${proc.status}`,
          provenBugsCount: 0,
          provenGapsCount: 0,
          verifiedTestsCount: 0,
          inlineCommentsCount: 0,
          provenBugSignatures: [],
          wallMs
        };
      }
    }
    results.push(row);
    console.log(
      `  ${row.id.padEnd(25)} [${row.groundTruth.padEnd(13)}] base=${row.baselinePassed ? 'PASS' : 'FAIL'} ` +
        `bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} cmts=${row.inlineCommentsCount} (${(row.wallMs / 1000).toFixed(1)}s)`
    );
    if (row.provenBugSignatures.length > 0) console.log(`      sig: ${row.provenBugSignatures.join(' | ')}`);
    if (!row.baselinePassed && row.baselineFailureReason) console.log(`      baseFail: ${row.baselineFailureReason}`);
  }

  const passedRows = results.filter((r) => r.baselinePassed);
  const summary = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: sha,
    agentSubmission: '20260217_mini-v2.0.0_claude-4-6-opus',
    dataset: 'princeton-nlp/SWE-bench_Verified',
    totalCases: results.length,
    baselinePassedCount: passedRows.length,
    allCasesMetrics: {
      strictBug: computeMetrics(results, (r) => r.provenBugsCount > 0),
      inlineAlerting: computeMetrics(results, (r) => r.inlineCommentsCount > 0),
      anyProvenSignal: computeMetrics(results, (r) => r.provenBugsCount > 0 || r.provenGapsCount > 0)
    },
    baselinePassedOnlyMetrics: {
      strictBug: computeMetrics(passedRows, (r) => r.provenBugsCount > 0),
      inlineAlerting: computeMetrics(passedRows, (r) => r.inlineCommentsCount > 0),
      anyProvenSignal: computeMetrics(passedRows, (r) => r.provenBugsCount > 0 || r.provenGapsCount > 0)
    },
    results
  };

  const outPath = path.join(ROOT, 'bench', 'swebench-opus-46-v8-results.json');
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`\nSaved Real Claude 4.6 Opus SWE-bench Verified eval -> ${outPath}`);
  console.log('ALL CASES (N=' + results.length + '):', JSON.stringify(summary.allCasesMetrics));
  console.log('BASE-PASS ONLY (N=' + passedRows.length + '):', JSON.stringify(summary.baselinePassedOnlyMetrics));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
