/**
 * Wild 2026 Production `Co-Authored-By: Claude` PR Evaluation (`bench/run-wild-2026-claude-prs.mjs`).
 *
 * Evaluates strictly frozen Conclave (`packages/check-diff/dist/conclave-diff.cjs`, Zero-LLM, $0.0000)
 * on REAL merged 2026 production PRs co-authored by Claude Opus 5.5 / 5 / 4.7 / Sonnet 5.5 across:
 *   - `honojs/hono` (TypeScript + Vitest)
 *   - `modelcontextprotocol/python-sdk` (Python + pytest)
 *
 * Every single commit is a real third-party production PR with real agent-written unit tests
 * that passed real GitHub Actions CI (ZERO author-constructed cases).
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
const EXPECTED_SHA =
  process.env.CONCLAVE_EXPECTED_SHA256 ?? 'AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770';
const OUT_PATH = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'wild-2026-claude-prs-v14-results.json');

const WILD_DIR = path.join(os.homedir(), 'tc', 'wild-ai-prs');
const HONO_DIR = path.join(WILD_DIR, 'hono');
const MCP_DIR = path.join(WILD_DIR, 'mcp-python-sdk');
const MCP_PY = path.join(os.homedir(), 'tc', 'venv-mcp', 'bin', 'python');

const HONO_COMMITS = [
  { sha: '8b7f9e9', pr: '#5483', title: 'fix(aws-lambda): sanitize non-ASCII header values in API Gateway v2 events' },
  { sha: 'ae401f0', pr: '#5451', title: 'fix(css): keep the descendant combinator before a pseudo-class when minifying' },
  { sha: '2013fed', pr: '#5450', title: 'fix(css): keep "//" inside an unquoted url() when minifying' },
  { sha: '9b4e9c2', pr: '#5357', title: 'fix(accept): clamp a negative q to 0, not 1' },
  { sha: 'd22ff9c', pr: '#4973', title: 'fix(utils/ipaddr): expand "::" to eight zero groups' },
  { sha: 'bfba97c', pr: '#4893', title: 'fix(jsx): normalize SVG attributes on the <svg> root element' },
  { sha: 'bd26c31', pr: '#4724', title: 'perf(trie-router): improve performance (1.5x ~ 2.0x)' }
];

const MCP_COMMITS = [
  { sha: '5b6653f', pr: '#4105', title: 'Stop HttpResource corrupting binary responses' },
  { sha: '823b6e2', pr: '#4095', title: 'Warn when a resource template is registered twice' },
  { sha: 'f4f41f9', pr: '#4104', title: 'Match the percent-encoded form of resource URIs and templates' },
  { sha: '0d4ee08', pr: '#4102', title: 'Wrap non-object RootModel tool output for legacy clients' },
  { sha: '3697454', pr: '#4099', title: 'Warn about handler parameters that cannot be passed by name' },
  { sha: 'b5414b1', pr: '#4098', title: 'Make tools with aliased parameters callable' },
  { sha: '222e176', pr: '#4097', title: 'Name scopes in Bearer challenges and omit error when no token sent' },
  { sha: 'affe3bb', pr: '#4101', title: 'Correct grant errors at /token and challenge failed Basic auth' },
  { sha: 'e9a0f37', pr: '#4100', title: 'Accept an explicit default port in the OAuth server URL' },
  { sha: '89b214e', pr: '#4122', title: 'Keep a session working when its event store fails a write' },
  { sha: 'ef34c57', pr: '#4123', title: 'Rename survive_network_errors to keep_open_on_network_error' },
  { sha: '3467a8c', pr: '#4083', title: 'Cap MCPServer completions at 100 values' },
  { sha: 'fcfd874', pr: '#4079', title: 'Let clients skip output schema validation' },
  { sha: '879f4b0', pr: '#4090', title: 'Answer malformed requests instead of dropping them' },
  { sha: 'ebabc38', pr: '#4087', title: 'Let OAuthClientProvider callers generate the state parameter' },
  { sha: '06cee6e', pr: '#4068', title: 'Keep raising ValueError from direct prompt calls' }
];

function gitChangedFiles(cwd, sha) {
  const out = execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', sha], { cwd, encoding: 'utf8' });
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function runConclaveOnCommit({ repoName, repoDir, sha, pr, title, lang }) {
  const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
  const changed = gitChangedFiles(repoDir, sha);
  const testFiles = changed.filter((f) =>
    lang === 'ts' ? /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(f) : /(^|\/)test_.*\.py$|_test\.py$/.test(f)
  );
  const srcFiles = changed.filter((f) =>
    lang === 'ts'
      ? /^src\/.*\.tsx?$/.test(f) && !/\.(test|spec)\./.test(f)
      : /^src\/.*\.py$/.test(f) && !testFiles.includes(f)
  );

  if (srcFiles.length === 0 || testFiles.length === 0) {
    return {
      repo: repoName,
      lang,
      sha,
      pr,
      title,
      skipped: true,
      skipReason: `src=${srcFiles.length}, test=${testFiles.length}`
    };
  }

  try {
    execFileSync('git', ['checkout', '-q', '--force', sha], { cwd: repoDir, stdio: 'pipe' });

    const testCmd =
      lang === 'ts'
        ? `./node_modules/.bin/vp test --run ${testFiles.join(' ')}`
        : `${MCP_PY} -m pytest -q -o filterwarnings=ignore ${testFiles.join(' ')}`;

    const t0 = Date.now();
    const proc = spawnSync(
      process.execPath,
      [
        BUNDLE_PATH,
        '--diff',
        `${sha}~1`,
        '--test',
        testCmd,
        '--coverage-mode',
        'auto',
        '--air-gapped',
        '--max-comments',
        '3',
        '--intent',
        title,
        ...srcFiles
      ],
      { cwd: repoDir, encoding: 'utf8', timeout: 120_000 }
    );
    const elapsedMs = Date.now() - t0;
    const out = String(proc.stdout ?? '');
    const startIdx = out.indexOf('{');
    if (startIdx < 0) {
      return {
        repo: repoName,
        lang,
        sha,
        pr,
        title,
        ok: false,
        elapsedMs,
        error: `No JSON stdout (exit=${proc.status}): ${String(proc.stderr ?? '').slice(0, 260)}`
      };
    }

    const rep = JSON.parse(out.slice(startIdx));
    const comments = (rep.githubReview?.comments ?? []).map((c) => ({
      filePath: c.path ?? c.filePath,
      line: c.line,
      body: String(c.body ?? '').slice(0, 220)
    }));
    const bugs = (rep.provenProductionBugs ?? []).map((b) => ({
      filePath: b.filePath,
      line: b.line ?? b.lineStart,
      bugClass: b.bugClass,
      summary: String(b.summary ?? b.errorSignature ?? '').slice(0, 200)
    }));

    return {
      repo: repoName,
      lang,
      sha,
      pr,
      title,
      srcFiles,
      testFiles,
      ok: true,
      elapsedMs,
      baselinePassed: Boolean(rep.baselineTestsPassed),
      provenBugsCount: bugs.length,
      provenUncaughtCount: (rep.provenUncaughtFaults ?? []).length,
      inlineCommentsCount: comments.length,
      flagged: comments.length > 0 || bugs.length > 0,
      bugs,
      comments
    };
  } finally {
    try {
      execFileSync('git', ['checkout', '-q', '--force', origHead], { cwd: repoDir, stdio: 'pipe' });
    } catch {
      // ignore
    }
  }
}

function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (sha !== EXPECTED_SHA.toUpperCase()) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_SHA}, got ${sha}`);
  }
  console.log(`=== WILD 2026 Co-Authored-By: Claude PRODUCTION PR EVALUATION ===`);
  console.log(`Frozen Conclave SHA-256: ${sha}`);

  const results = [];
  for (const c of HONO_COMMITS) {
    const r = runConclaveOnCommit({ repoName: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts', ...c });
    results.push(r);
    console.log(
      `  [hono ${c.pr}] base=${r.baselinePassed} flagged=${r.flagged} bugs=${r.provenBugsCount ?? 0} cmts=${r.inlineCommentsCount ?? 0} (${r.elapsedMs ?? 0}ms) ${r.error ?? r.skipReason ?? ''}`
    );
  }
  for (const c of MCP_COMMITS) {
    const r = runConclaveOnCommit({ repoName: 'modelcontextprotocol/python-sdk', repoDir: MCP_DIR, lang: 'py', ...c });
    results.push(r);
    console.log(
      `  [mcp  ${c.pr}] base=${r.baselinePassed} flagged=${r.flagged} bugs=${r.provenBugsCount ?? 0} cmts=${r.inlineCommentsCount ?? 0} (${r.elapsedMs ?? 0}ms) ${r.error ?? r.skipReason ?? ''}`
    );
  }

  const evaluated = results.filter((r) => r.ok && r.baselinePassed);
  const flagged = evaluated.filter((r) => r.flagged);
  const crashFlagged = evaluated.filter((r) => (r.provenBugsCount ?? 0) > 0);
  const summary = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: sha,
    totalAttempted: results.length,
    baselinePassing: evaluated.length,
    baselineFailedOrSkipped: results.length - evaluated.length,
    flaggedCount: flagged.length,
    silentCount: evaluated.length - flagged.length,
    crashBugsFlagged: crashFlagged.length,
    medianMs: evaluated.length
      ? evaluated.map((r) => r.elapsedMs).sort((a, b) => a - b)[Math.floor(evaluated.length / 2)]
      : 0,
    byRepo: {
      hono: {
        passing: evaluated.filter((r) => r.repo === 'honojs/hono').length,
        flagged: flagged.filter((r) => r.repo === 'honojs/hono').length,
        crashFlagged: crashFlagged.filter((r) => r.repo === 'honojs/hono').length
      },
      mcpPythonSdk: {
        passing: evaluated.filter((r) => r.repo === 'modelcontextprotocol/python-sdk').length,
        flagged: flagged.filter((r) => r.repo === 'modelcontextprotocol/python-sdk').length,
        crashFlagged: crashFlagged.filter((r) => r.repo === 'modelcontextprotocol/python-sdk').length
      }
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify({ summary, results }, null, 2));
  console.log('\n=== WILD 2026 CLAUDE PR SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main();
