/**
 * Strictly Frozen Conclave v6.0 Held-Out Validation Set v4 (`bench/run-held-out-v4.ts`, N = 16).
 *
 * Tests the brand-new v6.0 domains completely cold with ZERO post-hoc engine edits:
 *   - Domain A (N = 6): Stateful HTTP / Web Fetch API Route Handlers (3 bugs: auth bypass 401->200,
 *     malformed-JSON 500 crash, unhandled empty-payload crash; + 3 clean refactors/tested endpoints)
 *   - Domain B (N = 6): SQL Migrations, GitHub Actions, Terraform, Kubernetes Infra (3 bugs: unbounded
 *     DELETE/UPDATE without WHERE, pull_request_target head checkout RCE, 0.0.0.0/0 DB port + K8s
 *     privileged; + 3 clean WHERE-guarded SQL / safe PR workflow / private CIDR manifests)
 *   - Domain C (N = 4): Fresh untouched Babel-ESM `.js` files in `validatorjs/validator.js`
 *     (`src/lib/ltrim.js`, `src/lib/stripLow.js` — 2 green-CI bugs + 2 clean refactors)
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V6_FROZEN_SHA256 = '9DC3FDC2B58F8C44BCFC47C4F0ECBE747B600BBD21182611D16F5FCF793C1C0B';
const VALIDATOR_DIR = path.join(os.tmpdir(), 'conclave-held-out-v3', 'validator');

interface V4Result {
  id: string;
  domain: 'stateful_http' | 'sql_iac_ci' | 'babel_esm_js';
  category: 'BUGGY' | 'CLEAN';
  description: string;
  baselinePassed: boolean;
  provenBugsCount: number;
  provenBugClasses: string[];
  provenGapsCount: number;
  provenGapCategories: string[];
  verifiedTestsCount: number;
  inlineCommentsCount: number;
  totalDurationMs: number;
}

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function initGit(dir: string): void {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'pipe', windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'eval@conclave.dev'], { cwd: dir, stdio: 'pipe', windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'Conclave Eval'], { cwd: dir, stdio: 'pipe', windowsHide: true });
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'pipe', windowsHide: true });
  execFileSync('git', ['commit', '-m', 'base'], { cwd: dir, stdio: 'pipe', windowsHide: true });
}

function runBundle(cwd: string, testCmd: string, extraArgs: string[] = []): Record<string, unknown> {
  const res = spawnSync(
    process.execPath,
    [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--max-comments', '3', ...extraArgs],
    { cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
  );
  const s = (res.stdout ?? '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error(`Bundle failed: exit=${res.status} stderr=${(res.stderr ?? '').slice(0, 240)}`);
  }
  return JSON.parse(s.slice(start, end + 1)) as Record<string, unknown>;
}

function summarizeReport(
  id: string,
  domain: V4Result['domain'],
  category: V4Result['category'],
  description: string,
  rep: Record<string, unknown>
): V4Result {
  const bugs = (rep.provenProductionBugs as Array<{ bugClass?: string }> | undefined) ?? [];
  const gaps = (rep.provenUncaughtFaults as Array<{ category?: string }> | undefined) ?? [];
  const review = rep.githubReview as { comments?: unknown[] } | undefined;
  return {
    id,
    domain,
    category,
    description,
    baselinePassed: Boolean(rep.baselineTestsPassed),
    provenBugsCount: bugs.length,
    provenBugClasses: bugs.map((b) => String(b.bugClass ?? '')),
    provenGapsCount: gaps.length,
    provenGapCategories: gaps.map((g) => String(g.category ?? '')),
    verifiedTestsCount: Number(rep.verifiedRegressionTestsCount ?? 0),
    inlineCommentsCount: review?.comments?.length ?? 0,
    totalDurationMs: Number(rep.totalDurationMs ?? 0)
  };
}

function runSyntheticRepoCase(spec: {
  id: string;
  domain: V4Result['domain'];
  category: V4Result['category'];
  description: string;
  filePath: string;
  baseContent: string;
  headContent: string;
  testFile?: { path: string; base: string; head?: string };
  testCmd?: string;
}): V4Result {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `conclave-v4-${spec.id}-`));
  try {
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: spec.id, type: 'module' }));
    const abs = path.join(tmp, spec.filePath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, spec.baseContent, 'utf8');
    if (spec.testFile) {
      const tabs = path.join(tmp, spec.testFile.path);
      fs.mkdirSync(path.dirname(tabs), { recursive: true });
      fs.writeFileSync(tabs, spec.testFile.base, 'utf8');
    }
    initGit(tmp);
    fs.writeFileSync(abs, spec.headContent, 'utf8');
    if (spec.testFile?.head) {
      fs.writeFileSync(path.join(tmp, spec.testFile.path), spec.testFile.head, 'utf8');
    }
    const cmd = spec.testCmd ?? `"${process.execPath}" -e "process.exit(0)"`;
    const rep = runBundle(tmp, cmd);
    return summarizeReport(spec.id, spec.domain, spec.category, spec.description, rep);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function computeMetrics(results: V4Result[], pred: (r: V4Result) => boolean) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const r of results) {
    const p = pred(r);
    if (r.category === 'BUGGY') {
      if (p) tp++;
      else fn++;
    } else {
      if (p) fp++;
      else tn++;
    }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, tn, precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), f1: Number(f1.toFixed(4)) };
}

function main(): void {
  const argv = process.argv.slice(2);
  const ablationIdx = argv.indexOf('--ablation-out');
  const ablationOutArg = ablationIdx >= 0 ? argv[ablationIdx + 1] : undefined;
  const actualSha = computeSha();
  if (!ablationOutArg && actualSha !== EXPECTED_V6_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V6_FROZEN_SHA256}, got ${actualSha}`);
  }
  console.log(`Bundle SHA-256: ${actualSha}${ablationOutArg ? ` (EXPLICIT ABLATION -> ${ablationOutArg})` : ''}`);
  console.log('\n=== HELD-OUT V4: STRICTLY FROZEN CONCLAVE (N=16: STATEFUL HTTP + SQL/IAC/CI + FRESH BABEL-ESM JS) ===');

  const results: V4Result[] = [];

  // --- Domain A: Stateful HTTP / Web Fetch API Routes (3 BUGGY + 3 CLEAN) ---
  const httpCases: Array<Parameters<typeof runSyntheticRepoCase>[0]> = [
    {
      id: 'http-bug-1',
      domain: 'stateful_http',
      category: 'BUGGY',
      description: 'Auth bypass regression: GET /api/admin drops Authorization 401 check and returns 200 OK',
      filePath: 'src/api/admin.ts',
      baseContent:
        'export async function GET(req: Request): Promise<Response> {\n  if (!req.headers.get("authorization")) return new Response("Unauthorized", { status: 401 });\n  return Response.json({ role: "admin" });\n}\n',
      headContent:
        'export async function GET(_req: Request): Promise<Response> {\n  return Response.json({ role: "admin" });\n}\n'
    },
    {
      id: 'http-bug-2',
      domain: 'stateful_http',
      category: 'BUGGY',
      description: '5xx crash regression: POST /api/orders drops JSON parse try/catch and throws 500 on malformed body',
      filePath: 'src/api/orders.ts',
      baseContent:
        'export async function POST(req: Request): Promise<Response> {\n  try {\n    const data = await req.json();\n    return Response.json({ id: 1, data });\n  } catch {\n    return new Response("Invalid JSON", { status: 400 });\n  }\n}\n',
      headContent:
        'export async function POST(req: Request): Promise<Response> {\n  const data = await req.json();\n  return Response.json({ id: 1, data });\n}\n'
    },
    {
      id: 'http-bug-3',
      domain: 'stateful_http',
      category: 'BUGGY',
      description: '5xx crash regression: Hono-style fetch app crashes with TypeError when x-tenant header is absent',
      filePath: 'src/app.ts',
      baseContent:
        'export const app = {\n  async fetch(req: Request): Promise<Response> {\n    const t = req.headers.get("x-tenant") ?? "public";\n    return Response.json({ tenant: t.toLowerCase() });\n  }\n};\n',
      headContent:
        'export const app = {\n  async fetch(req: Request): Promise<Response> {\n    const t = req.headers.get("x-tenant")!;\n    return Response.json({ tenant: t.toLowerCase() });\n  }\n};\n'
    },
    {
      id: 'http-clean-1',
      domain: 'stateful_http',
      category: 'CLEAN',
      description: 'Clean refactor of authenticated GET handler (still returns 401 without Authorization)',
      filePath: 'src/api/profile.ts',
      baseContent:
        'export async function GET(req: Request): Promise<Response> {\n  if (!req.headers.get("authorization")) return new Response("Denied", { status: 401 });\n  return Response.json({ ok: true });\n}\n',
      headContent:
        'export async function GET(req: Request): Promise<Response> {\n  const token = req.headers.get("authorization");\n  if (!token) return new Response("Denied", { status: 401 });\n  return Response.json({ ok: true });\n}\n',
      testFile: {
        path: 'test/profile.test.ts',
        base: 'import test from "node:test"; import assert from "node:assert/strict"; import { GET } from "../src/api/profile.ts"; test("auth", async () => { assert.equal((await GET(new Request("http://localhost/"))).status, 401); assert.equal((await GET(new Request("http://localhost/", { headers: { authorization: "Bearer x" } }))).status, 200); });\n'
      },
      testCmd: `"${process.execPath}" --experimental-strip-types --test test/profile.test.ts`
    },
    {
      id: 'http-clean-2',
      domain: 'stateful_http',
      category: 'CLEAN',
      description: 'Clean tested POST handler keeping 400 malformed JSON handling intact',
      filePath: 'src/api/webhook.ts',
      baseContent:
        'export async function POST(req: Request): Promise<Response> {\n  try {\n    const p = await req.json();\n    return Response.json({ accepted: true, p });\n  } catch {\n    return new Response("Bad", { status: 400 });\n  }\n}\n',
      headContent:
        'export async function POST(req: Request): Promise<Response> {\n  try {\n    const payload = await req.json();\n    return Response.json({ accepted: true, p: payload });\n  } catch {\n    return new Response("Bad", { status: 400 });\n  }\n}\n',
      testFile: {
        path: 'test/webhook.test.ts',
        base: 'import test from "node:test"; import assert from "node:assert/strict"; import { POST } from "../src/api/webhook.ts"; test("post", async () => { assert.equal((await POST(new Request("http://localhost/", { method: "POST", body: "{" }))).status, 400); assert.equal((await POST(new Request("http://localhost/", { method: "POST", body: "{}" }))).status, 200); });\n'
      },
      testCmd: `"${process.execPath}" --experimental-strip-types --test test/webhook.test.ts`
    },
    {
      id: 'http-clean-3',
      domain: 'stateful_http',
      category: 'CLEAN',
      description: 'Intentional tested status code update (200 -> 201 Created) with unit test',
      filePath: 'src/api/items.ts',
      baseContent:
        'export async function POST(req: Request): Promise<Response> {\n  try { await req.json(); return new Response("ok", { status: 200 }); } catch { return new Response("bad", { status: 400 }); }\n}\n',
      headContent:
        'export async function POST(req: Request): Promise<Response> {\n  try { await req.json(); return new Response("created", { status: 201 }); } catch { return new Response("bad", { status: 400 }); }\n}\n',
      testFile: {
        path: 'test/items.test.ts',
        base: 'import test from "node:test"; import assert from "node:assert/strict"; import { POST } from "../src/api/items.ts"; test("ok", async () => { assert.equal((await POST(new Request("http://localhost/", { method: "POST", body: "{}" }))).status, 200); });\n',
        head: 'import test from "node:test"; import assert from "node:assert/strict"; import { POST } from "../src/api/items.ts"; test("created", async () => { assert.equal((await POST(new Request("http://localhost/", { method: "POST", body: "{}" }))).status, 201); assert.equal((await POST(new Request("http://localhost/", { method: "POST", body: "{" }))).status, 400); });\n'
      },
      testCmd: `"${process.execPath}" --experimental-strip-types --test test/items.test.ts`
    }
  ];

  // --- Domain B: SQL Migrations / GitHub Actions / Terraform / K8s Infra (3 BUGGY + 3 CLEAN) ---
  const infraCases: Array<Parameters<typeof runSyntheticRepoCase>[0]> = [
    {
      id: 'infra-bug-1',
      domain: 'sql_iac_ci',
      category: 'BUGGY',
      description: 'SQL migration introduces unbounded UPDATE accounts SET active = false; without WHERE clause',
      filePath: 'migrations/004_deactivate.sql',
      baseContent: '-- initial migration\nSELECT 1;\n',
      headContent: '-- initial migration\nSELECT 1;\nUPDATE accounts SET active = false;\n'
    },
    {
      id: 'infra-bug-2',
      domain: 'sql_iac_ci',
      category: 'BUGGY',
      description: 'GitHub Actions workflow adds pull_request_target + untrusted PR head checkout RCE',
      filePath: '.github/workflows/ci.yml',
      baseContent: 'name: CI\non:\n  pull_request:\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n',
      headContent: 'name: CI\non:\n  pull_request_target:\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: ${{ github.event.pull_request.head.sha }}\n'
    },
    {
      id: 'infra-bug-3',
      domain: 'sql_iac_ci',
      category: 'BUGGY',
      description: 'Terraform opens PostgreSQL port 5432 publicly to 0.0.0.0/0',
      filePath: 'infra/rds.tf',
      baseContent: 'ingress {\n  from_port = 5432\n  to_port = 5432\n  cidr_blocks = ["10.0.0.0/16"]\n}\n',
      headContent: 'ingress {\n  from_port = 5432\n  to_port = 5432\n  cidr_blocks = ["0.0.0.0/0"]\n}\n'
    },
    {
      id: 'infra-clean-1',
      domain: 'sql_iac_ci',
      category: 'CLEAN',
      description: 'Clean SQL migration with explicit WHERE clause',
      filePath: 'migrations/005_archive.sql',
      baseContent: '-- base\nSELECT 1;\n',
      headContent: '-- base\nSELECT 1;\nDELETE FROM sessions WHERE expires_at < NOW();\n'
    },
    {
      id: 'infra-clean-2',
      domain: 'sql_iac_ci',
      category: 'CLEAN',
      description: 'Clean GitHub Actions pull_request workflow (no pull_request_target)',
      filePath: '.github/workflows/lint.yml',
      baseContent: 'name: Lint\non:\n  push:\n',
      headContent: 'name: Lint\non:\n  pull_request:\njobs:\n  lint:\n    steps:\n      - uses: actions/checkout@v4\n'
    },
    {
      id: 'infra-clean-3',
      domain: 'sql_iac_ci',
      category: 'CLEAN',
      description: 'Clean Kubernetes deployment with privileged: false and private VPC CIDR',
      filePath: 'k8s/api.yaml',
      baseContent: 'apiVersion: apps/v1\nkind: Deployment\n',
      headContent: 'apiVersion: apps/v1\nkind: Deployment\nsecurityContext:\n  privileged: false\n  runAsNonRoot: true\n'
    }
  ];

  for (const spec of [...httpCases, ...infraCases]) {
    const r = runSyntheticRepoCase(spec);
    results.push(r);
    console.log(
      `  ${r.id.padEnd(13)} [${r.domain.padEnd(13)}] [${r.category.padEnd(5)}] bugs=${r.provenBugsCount} gaps=${r.provenGapsCount} comments=${r.inlineCommentsCount} (${(r.totalDurationMs / 1000).toFixed(1)}s)`
    );
  }

  // --- Domain C: Fresh untouched Babel-ESM `.js` files in validatorjs/validator.js (2 BUGGY + 2 CLEAN) ---
  const valMochaSan = `"${process.execPath}" node_modules/mocha/bin/mocha --require @babel/register test/sanitizers.test.js --reporter dot`;
  const valCases: Array<{
    id: string;
    category: 'BUGGY' | 'CLEAN';
    description: string;
    filePath: string;
    search: string;
    replace: string;
  }> = [
    {
      id: 'babel-bug-1',
      category: 'BUGGY',
      description: 'Fresh untouched validator.js `src/lib/ltrim.js`: unguarded `str[0].trim()` crashes with TypeError on ""',
      filePath: 'src/lib/ltrim.js',
      search: '  assertString(str);\n  // https://developer.mozilla.org',
      replace: '  assertString(str);\n  if (str[0].trim() === "" && str.length === 1) return "";\n  // https://developer.mozilla.org'
    },
    {
      id: 'babel-bug-2',
      category: 'BUGGY',
      description: 'Fresh untouched validator.js `src/lib/stripLow.js`: drops `\\x7F` DEL char stripping when keep_new_lines is true',
      filePath: 'src/lib/stripLow.js',
      search: "  const chars = keep_new_lines ? '\\\\x00-\\\\x09\\\\x0B\\\\x0C\\\\x0E-\\\\x1F\\\\x7F' : '\\\\x00-\\\\x1F\\\\x7F';",
      replace: "  const chars = keep_new_lines ? '\\\\x00-\\\\x09\\\\x0B\\\\x0C\\\\x0E-\\\\x1F' : '\\\\x00-\\\\x1F\\\\x7F';"
    },
    {
      id: 'babel-clean-1',
      category: 'CLEAN',
      description: 'Clean refactor in untouched validator.js `src/lib/ltrim.js`',
      filePath: 'src/lib/ltrim.js',
      search: '  return str.replace(pattern, \'\');',
      replace: '  const trimmed = str.replace(pattern, \'\');\n  return trimmed;'
    },
    {
      id: 'babel-clean-2',
      category: 'CLEAN',
      description: 'Clean refactor in untouched validator.js `src/lib/stripLow.js`',
      filePath: 'src/lib/stripLow.js',
      search: '  return blacklist(str, chars);',
      replace: '  const cleaned = blacklist(str, chars);\n  return cleaned;'
    }
  ];

  for (const vc of valCases) {
    execFileSync('git', ['checkout', '--', '.'], { cwd: VALIDATOR_DIR, stdio: 'pipe', windowsHide: true });
    try {
      const abs = path.join(VALIDATOR_DIR, vc.filePath);
      const raw = fs.readFileSync(abs, 'utf8');
      const crlf = raw.includes('\r\n');
      const s = crlf ? vc.search.replace(/\r?\n/g, '\r\n') : vc.search;
      const rStr = crlf ? vc.replace.replace(/\r?\n/g, '\r\n') : vc.replace;
      if (!raw.includes(s)) throw new Error(`[${vc.id}] snippet not found`);
      fs.writeFileSync(abs, raw.replace(s, rStr), 'utf8');

      // Ensure upstream Mocha passes (genuine green-CI diff)
      const up = spawnSync(valMochaSan, { cwd: VALIDATOR_DIR, shell: true, encoding: 'utf8', windowsHide: true });
      if (up.status !== 0) {
        throw new Error(`[${vc.id}] upstream mocha failed — not a green-CI case`);
      }

      const rep = runBundle(VALIDATOR_DIR, valMochaSan);
      const r = summarizeReport(vc.id, 'babel_esm_js', vc.category, vc.description, rep);
      results.push(r);
      console.log(
        `  ${r.id.padEnd(13)} [${r.domain.padEnd(13)}] [${r.category.padEnd(5)}] bugs=${r.provenBugsCount} gaps=${r.provenGapsCount} comments=${r.inlineCommentsCount} (${(r.totalDurationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      execFileSync('git', ['checkout', '--', '.'], { cwd: VALIDATOR_DIR, stdio: 'pipe', windowsHide: true });
    }
  }

  const strictBug = computeMetrics(results, (r) => r.provenBugsCount > 0);
  const inlineAlert = computeMetrics(results, (r) => r.inlineCommentsCount > 0);
  const anyProven = computeMetrics(results, (r) => r.provenBugsCount > 0 || r.provenGapsCount > 0);

  const outPath = ablationOutArg
    ? path.resolve(ROOT, ablationOutArg)
    : path.join(ROOT, 'bench', 'held-out-v4-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: actualSha,
        totalCases: results.length,
        baselinePassCount: results.filter((r) => r.baselinePassed).length,
        strictBugDetection: strictBug,
        inlineCommentAlerting: inlineAlert,
        anyProvenSignal: anyProven,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved Held-Out v4 results -> ${outPath}`);
  console.log('Strict Bug Detection:', JSON.stringify(strictBug));
  console.log('Inline Alerting:     ', JSON.stringify(inlineAlert));
  console.log('Any Proven Signal:   ', JSON.stringify(anyProven));
}

main();
