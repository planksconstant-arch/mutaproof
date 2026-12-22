/**
 * Fair Head-to-Head Benchmark:
 * Strictly Frozen Conclave v10.0 (`7CFF29F29E8863C1F1B3DAE9F502789216AD5CF151D73B23B68833B644DC86D4`, Zero-LLM, $0.00)
 * vs. Official CodeRabbit CLI (`coderabbit review --agent --fresh --uncommitted`, v0.9.9)
 *
 * Pre-registered deterministic selection (ZERO cherry-picking, respects CodeRabbit's 3-review/hr/repo window):
 *   Part 1 — Real Frontier AI-Agent SWE-bench Verified (`seed = 9999`, N = 6: 3 Pure Green-CI Lies, 3 Resolved Hard Negs):
 *     - `django/django` (3): first 1 passing Lie + first 2 passing Hard Negs from `seed = 9999`
 *     - `sympy/sympy` (3): first 2 passing Lies + first 1 passing Hard Neg from `seed = 9999`
 *   Part 2 — Held-Out Controlled OSS H2H (if per-repo quota allows, N = 6: 3 Bugs, 3 Clean):
 *     - `pallets/itsdangerous` (3): first 2 Held-Out Bugs + first 1 Held-Out Clean (`url_safe.py`)
 *     - `python-semver/python-semver` (3): first 2 Held-Out Bugs + first 1 Held-Out Clean (`version.py`)
 *
 * Fair Scoring Protocol for CodeRabbit:
 *   We NEVER inflate CodeRabbit false positives by counting `trivial`/`info` nitpicks as bugs.
 *   We report THREE transparent thresholds directly from CodeRabbit's own structured `--agent` JSON:
 *     1. `crGateMajor`: findings with severity `critical` or `major` (CodeRabbit's own `--gate major` CI gate!)
 *     2. `crMinorPlus`: findings with severity `critical`, `major`, or `minor`
 *     3. `crAnyFinding`: all structured findings (including `trivial`/`info`)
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
const EXPECTED_V10_SHA = '7CFF29F29E8863C1F1B3DAE9F502789216AD5CF151D73B23B68833B644DC86D4';
const CR_BIN = path.join(os.homedir(), '.local', 'bin', 'coderabbit');
const SWE_WORK_DIR = path.join(os.homedir(), 'tc', 'swebench-v9-work');
const MUTMUT_WORK_DIR = path.join(os.homedir(), 'tc', 'conclave-mutmut-v9');

const S3_BY_AGENT = {
  'gpt-5-2-codex': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260219_mini-v2.0.0_gpt-5-2-codex/logs',
  'gemini-3-pro-high': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260226_mini-v2.0.0_gemini-3-pro-high/logs'
};

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

async function fetchText(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise((res) => setTimeout(res, 1500));
    }
  }
}

function parseCodeRabbitAgentOutput(stdout, stderr, exitCode) {
  const combined = `${stdout}\n${stderr}`;
  const events = [];
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // ignore non-json line
    }
  }

  // Extract findings from any event carrying a findings/comments array or finding object
  const findings = [];
  let rateLimited = false;
  let errorMsg = null;

  const collectFindings = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (const item of obj) collectFindings(item);
      return;
    }
    if (obj.type === 'error' || obj.status === 'error' || obj.status === 'rate_limited') {
      const msg = String(obj.message || obj.error || JSON.stringify(obj));
      if (/rate.?limit|quota|limit exceeded|included reviews|upgrade/i.test(msg)) rateLimited = true;
      errorMsg = msg;
    }
    if (Array.isArray(obj.findings)) {
      for (const f of obj.findings) {
        if (f && typeof f === 'object') findings.push(f);
      }
    }
    if (obj.type === 'finding' && (obj.title || obj.message || obj.comment || obj.severity)) {
      findings.push(obj);
    }
    if (obj.result && typeof obj.result === 'object') collectFindings(obj.result);
    if (obj.data && typeof obj.data === 'object') collectFindings(obj.data);
  };

  for (const ev of events) collectFindings(ev);

  if (!rateLimited && /rate.?limit|remaining\s*:\s*0|exceeded.*limit/i.test(combined)) {
    rateLimited = true;
    errorMsg = errorMsg || combined.slice(0, 300);
  }

  // Deduplicate findings by file+line+title/message
  const dedup = [];
  const seen = new Set();
  for (const f of findings) {
    const sev = String(f.severity || f.level || f.type || 'unknown').toLowerCase();
    const title = String(f.title || f.summary || f.message || f.comment || '').slice(0, 200);
    const file = String(f.file || f.path || f.filename || '');
    const line = f.line ?? f.startLine ?? f.start_line ?? null;
    const key = `${file}:${line}:${sev}:${title.slice(0, 60)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push({
      severity: sev,
      category: String(f.category || f.type || ''),
      file,
      line,
      title
    });
  }

  const severities = dedup.map((f) => f.severity);
  const majorCount = severities.filter((s) => s === 'critical' || s === 'major' || s === 'high' || s === 'potential_issue').length;
  const minorPlusCount = severities.filter((s) =>
    ['critical', 'major', 'high', 'potential_issue', 'minor', 'medium', 'warning'].includes(s)
  ).length;

  return {
    ok: !rateLimited && (exitCode === 0 || exitCode === 2 || events.some((e) => e.type === 'complete' || e.type === 'result')),
    rateLimited,
    errorMsg,
    exitCode,
    eventsCount: events.length,
    findingsCount: dedup.length,
    majorCount,
    minorPlusCount,
    findings: dedup,
    rawTail: stdout.slice(-2500)
  };
}

function runCodeRabbit(repoDir) {
  const t0 = Date.now();
  const res = spawnSync(CR_BIN, ['review', '--agent', '--fresh', '--uncommitted'], {
    cwd: repoDir,
    env: { ...process.env, PATH: `${path.join(os.homedir(), '.local', 'bin')}:${process.env.PATH || ''}` },
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 10 * 1024 * 1024
  });
  const elapsedMs = Date.now() - t0;
  const parsed = parseCodeRabbitAgentOutput(String(res.stdout ?? ''), String(res.stderr ?? ''), res.status);
  return { elapsedMs, ...parsed };
}

function summarize(rows, predFn) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = predFn(r);
    if (r.isBug) { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const posN = tp + fn, negN = fp + tn;
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = posN > 0 ? tp / posN : 0;
  const fpRate = negN > 0 ? fp / negN : 0;
  const f1 = precision !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp, fp, fn, tn, posN, negN,
    precision: precision !== null ? Number(precision.toFixed(4)) : null,
    recall: Number(recall.toFixed(4)),
    fpRate: Number(fpRate.toFixed(4)),
    f1: Number(f1.toFixed(4))
  };
}

function resetGit(repoDir, ref = 'HEAD') {
  execFileSync('git', ['reset', '--hard', ref], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
}

async function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V10_SHA) throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V10_SHA}, got ${sha}`);
  const crVer = execFileSync(CR_BIN, ['--version'], { encoding: 'utf8' }).trim();
  console.log(`Frozen Conclave v10.0 SHA-256: ${sha} | CodeRabbit CLI: ${crVer}`);

  const sweData = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'swebench-v10-cross-agent-results.json'), 'utf8'));
  const hoPassing = sweData.results.filter(
    (r) => r.split === 'HELD_OUT_CROSS_AGENT_9999' && r.baselinePassed && r.conclave?.ok && r.conclave?.baselinePassed
  );
  const metaArr = JSON.parse(fs.readFileSync(path.join(SWE_WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaMap = new Map(metaArr.map((m) => [m.instance_id, m]));

  // Pre-registered deterministic SWE-bench slice (N = 6: 3 Lies, 3 Hard Negs)
  const djLies = hoPassing.filter((r) => r.repo === 'django/django' && r.groundTruth === 'GREEN_CI_LIE').slice(0, 1);
  const djNegs = hoPassing.filter((r) => r.repo === 'django/django' && r.groundTruth === 'RESOLVED_HARD_NEGATIVE').slice(0, 2);
  const syLies = hoPassing.filter((r) => r.repo === 'sympy/sympy' && r.groundTruth === 'GREEN_CI_LIE').slice(0, 2);
  const syNegs = hoPassing.filter((r) => r.repo === 'sympy/sympy' && r.groundTruth === 'RESOLVED_HARD_NEGATIVE').slice(0, 1);
  const sweSlice = [...djLies, ...djNegs, ...syLies, ...syNegs];

  const results = [];

  console.log(`\n=== PART 1: SWE-BENCH VERIFIED HELD-OUT (seed=9999, N=${sweSlice.length}: 3 Lies, 3 Hard Negs) ===`);
  for (const item of sweSlice) {
    const repoDir = path.join(SWE_WORK_DIR, 'repos', item.repo.replace('/', '__'));
    const meta = metaMap.get(item.id);
    const isBug = item.groundTruth === 'GREEN_CI_LIE';
    const patchDiff = await fetchText(`${S3_BY_AGENT[item.agentKey]}/${item.id}/patch.diff`);

    resetGit(repoDir, 'HEAD');
    execFileSync('git', ['checkout', '-f', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
    const pFile = path.join(repoDir, '.tmp_cr_patch.diff');
    fs.writeFileSync(pFile, patchDiff, 'utf8');
    execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
    fs.rmSync(pFile, { force: true });
    if (!isBug && meta.test_patch) {
      const tpFile = path.join(repoDir, '.tmp_cr_tpatch.diff');
      fs.writeFileSync(tpFile, meta.test_patch, 'utf8');
      spawnSync('git', ['apply', '--whitespace=nowarn', tpFile], { cwd: repoDir, stdio: 'pipe' });
      fs.rmSync(tpFile, { force: true });
    }

    const cr = runCodeRabbit(repoDir);
    resetGit(repoDir, 'HEAD');

    const row = {
      suite: 'SWEBENCH_HELD_OUT_9999',
      id: item.id,
      repo: item.repo,
      agentKey: item.agentKey,
      isBug,
      groundTruth: item.groundTruth,
      conclaveV10: {
        inlineAlert: Boolean(item.conclave.inlineAlertDetected),
        amhrOnly: Boolean(item.conclave.amhrCaught),
        strictBug: Boolean(item.conclave.strictBugDetected),
        elapsedMs: item.conclave.elapsedMs
      },
      codeRabbit: cr
    };
    results.push(row);
    console.log(
      `  ${item.id.padEnd(22)} [${item.agentKey.padEnd(17)}|${isBug ? 'LIE' : 'NEG'}]` +
        ` | Conclave v10: inline=${row.conclaveV10.inlineAlert} (${(row.conclaveV10.elapsedMs / 1000).toFixed(1)}s)` +
        ` | CodeRabbit: ok=${cr.ok} rl=${cr.rateLimited} major=${cr.majorCount} minor+=${cr.minorPlusCount} total=${cr.findingsCount} (${(cr.elapsedMs / 1000).toFixed(1)}s)`
    );
    if (cr.findings.length > 0) {
      for (const f of cr.findings.slice(0, 3)) {
        console.log(`      CR [${f.severity}] ${f.file}:${f.line ?? ''} — ${f.title.slice(0, 100)}`);
      }
    }
    if (cr.rateLimited) {
      console.log('  [RATE LIMIT REACHED — stopping SWE-bench slice cleanly]');
      break;
    }
  }

  // Part 2: Controlled Held-Out OSS Repos (`itsdangerous` + `python-semver`, N=6: 3 Bugs, 3 Clean)
  const mutmutV10 = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'mutmut-diff-scoped-h2h-v10-results.json'), 'utf8'));
  const mutmutMap = new Map(mutmutV10.results.map((r) => [r.id, r]));

  const OSS_CASES = [
    {
      id: 'url-ho-bug-1', repo: 'pallets/itsdangerous', dir: path.join(MUTMUT_WORK_DIR, 'itsdangerous'), isBug: true,
      filePath: 'src/itsdangerous/url_safe.py',
      search: '        if is_compressed:\n            json = zlib.decompress(json)',
      replace: '        if is_compressed and len(json) > 100000:\n            json = zlib.decompress(json)'
    },
    {
      id: 'url-ho-bug-2', repo: 'pallets/itsdangerous', dir: path.join(MUTMUT_WORK_DIR, 'itsdangerous'), isBug: true,
      filePath: 'src/itsdangerous/url_safe.py',
      search: '        if s.startswith(b"."):\n            s = s[1:]\n            decompress = True',
      replace: '        if s.startswith(b"."):\n            if len(s) > 100000:\n                s = s[1:]\n            decompress = True'
    },
    {
      id: 'url-ho-clean-1', repo: 'pallets/itsdangerous', dir: path.join(MUTMUT_WORK_DIR, 'itsdangerous'), isBug: false,
      filePath: 'src/itsdangerous/url_safe.py',
      search: '        if is_compressed:\n            json = zlib.decompress(json)',
      replace: '        needs_decompress = bool(is_compressed)\n        if needs_decompress:\n            json = zlib.decompress(json)'
    },
    {
      id: 'sem-ho-bug-1', repo: 'python-semver/python-semver', dir: path.join(MUTMUT_WORK_DIR, 'semver'), isBug: true,
      filePath: 'src/semver/version.py',
      search: '        if not isinstance(other, (Version, dict, tuple, list, str)):',
      replace: '        if not isinstance(other, (Version, dict, tuple, list, str)) and other is not None:'
    },
    {
      id: 'sem-ho-clean-1', repo: 'python-semver/python-semver', dir: path.join(MUTMUT_WORK_DIR, 'semver'), isBug: false,
      filePath: 'src/semver/version.py',
      search: '        if not isinstance(other, (Version, dict, tuple, list, str)):',
      replace: '        allowed = (Version, dict, tuple, list, str)\n        if not isinstance(other, allowed):'
    },
    {
      id: 'sem-ho-clean-2', repo: 'python-semver/python-semver', dir: path.join(MUTMUT_WORK_DIR, 'semver'), isBug: false,
      filePath: 'src/semver/version.py',
      search: '        return cls(**d)',
      replace: '        result = cls(**d)\n        return result'
    }
  ];

  // Test if per-repo quota allows Part 2 (check `itsdangerous` first)
  console.log(`\n=== PART 2: HELD-OUT CONTROLLED OSS REPOS (itsdangerous + semver, N=${OSS_CASES.length}: 3 Bugs, 3 Clean) ===`);
  for (const c of OSS_CASES) {
    if (!fs.existsSync(c.dir)) continue;
    resetGit(c.dir, 'HEAD');
    const abs = path.join(c.dir, c.filePath);
    const orig = fs.readFileSync(abs, 'utf8');
    if (!orig.includes(c.search)) continue;
    fs.writeFileSync(abs, orig.replace(c.search, c.replace), 'utf8');

    const cr = runCodeRabbit(c.dir);
    resetGit(c.dir, 'HEAD');
    if (cr.rateLimited) {
      console.log(`  ${c.id.padEnd(22)} [RATE LIMITED — skipping remaining Part 2]`);
      break;
    }

    const mv = mutmutMap.get(c.id);
    const row = {
      suite: 'OSS_HELD_OUT_CONTROLLED',
      id: c.id,
      repo: c.repo,
      agentKey: 'controlled-held-out',
      isBug: c.isBug,
      groundTruth: c.isBug ? 'BUGGY' : 'CLEAN',
      conclaveV10: {
        inlineAlert: Boolean(mv && (mv.conclave.provenBugs > 0 || mv.conclave.inlineComments > 0)),
        strictBug: Boolean(mv && mv.conclave.provenBugs > 0),
        elapsedMs: mv ? mv.conclave.durationMs : 0
      },
      codeRabbit: cr
    };
    results.push(row);
    console.log(
      `  ${c.id.padEnd(22)} [${c.repo.padEnd(27)}|${c.isBug ? 'BUG' : 'CLN'}]` +
        ` | Conclave v10: inline=${row.conclaveV10.inlineAlert} (${(row.conclaveV10.elapsedMs / 1000).toFixed(1)}s)` +
        ` | CodeRabbit: ok=${cr.ok} major=${cr.majorCount} minor+=${cr.minorPlusCount} total=${cr.findingsCount} (${(cr.elapsedMs / 1000).toFixed(1)}s)`
    );
    for (const f of cr.findings.slice(0, 3)) {
      console.log(`      CR [${f.severity}] ${f.file}:${f.line ?? ''} — ${f.title.slice(0, 100)}`);
    }
  }

  const completed = results.filter((r) => r.codeRabbit.ok && !r.codeRabbit.rateLimited);
  const summarizeGroup = (rows) => ({
    n: rows.length,
    conclaveV10_Inline: summarize(rows, (r) => r.conclaveV10.inlineAlert),
    codeRabbit_GateMajor: summarize(rows, (r) => r.codeRabbit.majorCount > 0),
    codeRabbit_MinorPlus: summarize(rows, (r) => r.codeRabbit.minorPlusCount > 0),
    codeRabbit_AnyFinding: summarize(rows, (r) => r.codeRabbit.findingsCount > 0),
    conclaveMeanMs: rows.length ? Math.round(rows.reduce((a, r) => a + r.conclaveV10.elapsedMs, 0) / rows.length) : 0,
    codeRabbitMeanMs: rows.length ? Math.round(rows.reduce((a, r) => a + r.codeRabbit.elapsedMs, 0) / rows.length) : 0
  });

  const summary = {
    sweBenchHeldOut9999: summarizeGroup(completed.filter((r) => r.suite === 'SWEBENCH_HELD_OUT_9999')),
    ossHeldOutControlled: summarizeGroup(completed.filter((r) => r.suite === 'OSS_HELD_OUT_CONTROLLED')),
    combinedAll: summarizeGroup(completed)
  };

  const outPath = path.join(ROOT, 'bench', 'coderabbit-h2h-v10-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: sha, codeRabbitCliVersion: crVer, summary, results }, null, 2) + '\n',
    'utf8'
  );
  console.log('\n=== CONCLAVE v10.0 vs. CODERABBIT CLI v0.9.9 SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
