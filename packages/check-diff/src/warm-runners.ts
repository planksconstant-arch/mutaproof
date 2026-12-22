/**
 * High-Speed Test Execution Layer:
 *   1. Zero-config test runner & diff-targeted test file discovery (Python, TS/JS, Go, Rust)
 *   2. Fail-fast mutant flag injection (`pytest -x`, `vitest --bail 1`, `go test -failfast`)
 *   3. Warm Single-Process In-Memory Python `pytest` Batch Runner (`2.67x` faster, ~92ms/fault)
 *   4. Warm Single-Process In-Memory Vitest `vmThreads` Batch Runner (`3.8x-7x` faster, ~300ms/fault)
 */

import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { discoverPythonToolchain, normalizePath } from './ast-mutators.js';
import { discoverCargoBinary, discoverGoBinary } from './go-rust-fuzzer.js';
import { wrapCommandWithSandbox } from './sandbox-runner.js';

const execFileAsync = promisify(execFile);

const SCRUBBED_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'CODEX_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'XAI_API_KEY',
  'HF_TOKEN',
  'MODEL_API_KEY',
  'GITHUB_TOKEN',
  'NPM_TOKEN',
  'CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM'
];

export function buildScrubbedTestEnv(extraEnv?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TZ: 'UTC',
    PYTHONDONTWRITEBYTECODE: '1',
    ...(extraEnv ?? {})
  };
  for (const k of SCRUBBED_ENV_KEYS) {
    delete env[k];
  }
  return env;
}

export interface AutoDetectedTestRunner {
  binary: string;
  args: string[];
  label: string;
  targetedTestFiles: string[];
  extraEnv?: Record<string, string>;
}

export interface WarmBatchItem {
  id: string;
  filePath: string;
  origContent: string;
  mutatedContent: string;
}

export type WarmBatchResultMap = Map<string, { passed: boolean; durationMs: number }>;

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function findMatchingTestFiles(projectRoot: string, sourceFiles: string[]): Promise<string[]> {
  const stemMatches = new Set<string>();
  const importMatches = new Set<string>();
  const stems = sourceFiles
    .map((f) => path.basename(f, path.extname(f)).replace(/^_+/, '').toLowerCase())
    .filter((s) => s.length >= 2 && s !== 'index' && s !== 'init');

  const isSlowSuite = (rel: string): boolean => /(?:^|\/)(?:e2e|integration|playwright|cypress|slow)\b/i.test(rel);
  const testDirs = ['tests', 'test', '__tests__', 'src'];
  const discoveredTests: string[] = [];

  for (const dir of testDirs) {
    const absDir = path.join(projectRoot, dir);
    if (!(await fileExists(absDir))) continue;
    const walk = async (cur: string, depth: number): Promise<void> => {
      if (depth > 3 || discoveredTests.length >= 120) return;
      const entries = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const full = path.join(cur, e.name);
        if (e.isDirectory()) {
          if (e.name !== '__pycache__' && e.name !== 'node_modules' && e.name !== 'dist') {
            await walk(full, depth + 1);
          }
        } else if (e.isFile()) {
          const rel = normalizePath(path.relative(projectRoot, full));
          if (dir === 'src' && !/\.(?:test|spec)\.|^test_.*_?\.py$|_test\.py$/i.test(e.name)) continue;
          discoveredTests.push(rel);
        }
      }
    };
    await walk(absDir, 0);
  }

  // Pass 1: Fast filename stem match (excluding slow e2e/integration suites when fast unit tests exist)
  for (const rel of discoveredTests) {
    const lower = path.basename(rel).toLowerCase();
    if (stems.some((stem) => lower.includes(stem))) {
      stemMatches.add(rel);
    }
  }

  // Pass 2: Import-graph match — finds test files with different names (e.g. checkout.test.ts importing discounts.ts!)
  if (stemMatches.size < 4 && stems.length > 0) {
    const importRx = new RegExp(`(?:from|import|require)\\s*[^\\n]{0,80}\\b(${stems.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
    for (const rel of discoveredTests) {
      if (stemMatches.has(rel) || importMatches.size >= 6) continue;
      try {
        const head = (await fs.readFile(path.join(projectRoot, rel), 'utf8')).slice(0, 3000);
        if (importRx.test(head)) {
          importMatches.add(rel);
        }
      } catch {
        // Ignore unreadable test file
      }
    }
  }

  const combined = [...stemMatches, ...importMatches];
  const fastOnly = combined.filter((f) => !isSlowSuite(f));
  return (fastOnly.length > 0 ? fastOnly : combined).slice(0, 8);
}

/**
 * Injects non-invasive fail-fast flags (`pytest -x --no-header -o addopts=`,
 * `vitest --bail 1 --pool=threads --no-file-parallelism`, `go test -failfast`) on mutant runs.
 */
export function injectFailFastTestArgs(binary: string, args: string[]): string[] {
  const joined = args.join(' ');
  const lowerBin = path.basename(binary).toLowerCase();

  if (
    args[0] === '-c' &&
    typeof args[1] === 'string' &&
    args[1].includes('pytest.main(') &&
    !args[1].includes('"-x"') &&
    !args[1].includes("'-x'")
  ) {
    const patched = args[1].replace(/pytest\.main\(\[/, 'pytest.main(["-x", "--no-header", "-o", "addopts=", ');
    return ['-c', patched, ...args.slice(2)];
  }
  if (
    (joined.includes('-m pytest') || lowerBin.startsWith('pytest')) &&
    !args.includes('-x') &&
    !args.includes('--exitfirst')
  ) {
    return [...args, '-x', '--no-header', '-o', 'addopts='];
  }
  if (joined.includes('vitest') && args.includes('run') && !args.includes('--bail')) {
    return [...args, '--bail', '1', '--pool=threads', '--no-file-parallelism'];
  }
  if ((joined.includes('jest') || lowerBin.startsWith('jest')) && !args.includes('--bail') && !args.includes('-b')) {
    const extra = ['--bail', '--runInBand'];
    if (!args.some((a) => a.startsWith('--coverage'))) extra.push('--coverage=false');
    return [...args, ...extra];
  }
  if (lowerBin.startsWith('go') && args[0] === 'test') {
    const extra: string[] = [];
    if (!args.includes('-failfast')) extra.push('-failfast');
    if (!args.includes('-count=1')) extra.push('-count=1');
    return ['test', ...extra, ...args.slice(1)];
  }
  return args;
}

export async function autoDetectTestRunner(
  projectRoot: string,
  targetFiles: string[]
): Promise<AutoDetectedTestRunner> {
  const root = path.resolve(projectRoot);
  const hasPy = targetFiles.some((f) => f.endsWith('.py'));
  const hasTsJs = targetFiles.some((f) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(f));
  const hasGo = targetFiles.some((f) => f.endsWith('.go'));
  const hasRust = targetFiles.some((f) => f.endsWith('.rs'));
  const matchedTests = await findMatchingTestFiles(root, targetFiles);

  if (
    hasPy ||
    (await fileExists(path.join(root, 'pyproject.toml'))) ||
    (await fileExists(path.join(root, 'pytest.ini')))
  ) {
    const venvPyCandidates = [
      path.join(root, '.venv', 'Scripts', 'python.exe'),
      path.join(root, '.venv', 'bin', 'python'),
      path.join(root, 'venv', 'Scripts', 'python.exe'),
      path.join(root, 'venv', 'bin', 'python')
    ];
    let localPyBin: string | undefined;
    for (const vp of venvPyCandidates) {
      if (await fileExists(vp)) {
        localPyBin = vp;
        break;
      }
    }
    const py = discoverPythonToolchain();
    const pyBin = localPyBin ?? py.pytestPythonBin ?? py.pythonBin ?? 'python';
    const pyTests = matchedTests.filter((t) => t.endsWith('.py'));
    const hasSrcDir = await fileExists(path.join(root, 'src'));
    const pyRoot = hasSrcDir ? 'src' : '.';
    const pytestArgs = pyTests.length > 0 ? ['-q', ...pyTests] : ['-q'];
    return {
      binary: pyBin,
      args: [
        '-c',
        `import os, sys, pytest; sys.path.insert(0, os.path.abspath(${JSON.stringify(pyRoot)})); raise SystemExit(pytest.main(${JSON.stringify(pytestArgs)}))`
      ],
      label: pyTests.length > 0 ? `pytest (${pyTests.join(', ')})` : 'pytest -q',
      targetedTestFiles: pyTests
    };
  }

  if (hasGo || (await fileExists(path.join(root, 'go.mod')))) {
    const pkgDirs = Array.from(
      new Set(
        targetFiles
          .filter((f) => f.endsWith('.go'))
          .map((f) => {
            const d = normalizePath(path.dirname(f));
            return d === '.' || !d ? '.' : `./${d}`;
          })
      )
    );
    const goBin = discoverGoBinary() ?? 'go';
    return {
      binary: goBin,
      args: ['test', '-count=1', ...(pkgDirs.length > 0 ? pkgDirs : ['./...'])],
      label: `go test -count=1 ${pkgDirs.length > 0 ? pkgDirs.join(' ') : './...'}`,
      targetedTestFiles: pkgDirs
    };
  }

  if (hasRust || (await fileExists(path.join(root, 'Cargo.toml')))) {
    const rsStems = targetFiles
      .filter((f) => f.endsWith('.rs'))
      .map((f) => path.basename(f, '.rs'))
      .filter((s) => s !== 'lib' && s !== 'main' && s !== 'mod');
    const rsFilter = rsStems.length === 1 ? ['--lib', rsStems[0]!] : ['--lib'];
    const cargoBin = discoverCargoBinary() ?? 'cargo';
    return {
      binary: cargoBin,
      args: ['test', '--quiet', ...rsFilter],
      label: `cargo test --quiet ${rsFilter.join(' ')}`,
      targetedTestFiles: rsStems,
      extraEnv: { CARGO_TARGET_DIR: path.join(root, 'target') }
    };
  }

  const pkgPath = path.join(root, 'package.json');
  if (hasTsJs || (await fileExists(pkgPath))) {
    const tsTests = matchedTests.filter((t) => /\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/.test(t));
    const vitestCli = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
    if (await fileExists(vitestCli)) {
      return {
        binary: process.execPath,
        args: [vitestCli, 'run', ...(tsTests.length > 0 ? tsTests : [])],
        label: tsTests.length > 0 ? `vitest run ${tsTests.join(' ')}` : 'vitest run',
        targetedTestFiles: tsTests
      };
    }
    const jestCli = path.join(root, 'node_modules', 'jest', 'bin', 'jest.js');
    if (await fileExists(jestCli)) {
      return {
        binary: process.execPath,
        args: [jestCli, ...(tsTests.length > 0 ? tsTests : [])],
        label: tsTests.length > 0 ? `jest ${tsTests.join(' ')}` : 'jest',
        targetedTestFiles: tsTests
      };
    }
    if (tsTests.length > 0) {
      return {
        binary: process.execPath,
        args: ['--experimental-strip-types', '--test', ...tsTests],
        label: `node --test ${tsTests.join(' ')}`,
        targetedTestFiles: tsTests
      };
    }
    return {
      binary: process.platform === 'win32' ? 'npm.cmd' : 'npm',
      args: ['test'],
      label: 'npm test',
      targetedTestFiles: []
    };
  }

  throw new Error(`Could not auto-detect test runner in ${root}. Pass --test "<command>" explicitly.`);
}

export async function runTestInDir(
  cwd: string,
  binary: string,
  args: string[],
  timeoutMs: number,
  extraEnv?: Record<string, string>
): Promise<{ passed: boolean; timedOut: boolean; durationMs: number; output: string }> {
  const t0 = performance.now();
  const wrapped = wrapCommandWithSandbox(cwd, binary, args);
  try {
    const { stdout, stderr } = await execFileAsync(wrapped.binary, wrapped.args, {
      cwd,
      timeout: timeoutMs,
      env: buildScrubbedTestEnv(extraEnv),
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    });
    return {
      passed: true,
      timedOut: false,
      durationMs: Number((performance.now() - t0).toFixed(1)),
      output: `${stdout}\n${stderr}`.trim().slice(0, 1200)
    };
  } catch (err: unknown) {
    const e = err as { killed?: boolean; signal?: string; stdout?: string; stderr?: string; message?: string };
    const timedOut = Boolean(e.killed || e.signal === 'SIGTERM');
    return {
      passed: false,
      timedOut,
      durationMs: Number((performance.now() - t0).toFixed(1)),
      output: `${e.stdout ?? ''}\n${e.stderr ?? e.message ?? ''}`.trim().slice(0, 1200)
    };
  }
}

function extractPytestForwardArgs(rawArgs: string[]): string[] {
  // Preserve positional paths AND value-bearing filter flags like `-k <expr>` / `-m <expr>`,
  // dropping only flags we explicitly set ourselves (`-q`, `-x`, `--no-header`, `-o ...`).
  const out: string[] = [];
  for (let i = 0; i < rawArgs.length; i++) {
    const tok = rawArgs[i]!;
    if (tok === '-o' || tok === '--override-ini') {
      i++;
      continue;
    }
    if (tok === '-q' || tok === '-x' || tok === '--exitfirst' || tok === '--no-header') continue;
    if (tok === '-k' || tok === '-m' || tok === '-W') {
      if (i + 1 < rawArgs.length) {
        out.push(tok, rawArgs[i + 1]!);
        i++;
      }
      continue;
    }
    if (tok === '--noconftest') {
      out.push(tok);
      continue;
    }
    if (!tok.startsWith('-')) {
      out.push(tok);
    }
  }
  return out;
}

export function parsePytestRunnerConfig(
  binary: string,
  args: string[],
  projectRoot: string
): { pyRoot: string; pytestTargets: string[] } | null {
  const lowerBin = path.basename(binary).toLowerCase();
  if (!lowerBin.startsWith('python') && !lowerBin.startsWith('py')) return null;

  if (args[0] === '-c' && typeof args[1] === 'string' && args[1].includes('pytest.main(')) {
    const rootMatch = /os\.path\.abspath\((["'])([^"']+)\1\)/.exec(args[1]);
    const listMatch = /pytest\.main\(\s*(\[[^\]]+\])\s*\)/.exec(args[1]);
    if (listMatch && listMatch[1]) {
      try {
        const parsedArgs = JSON.parse(listMatch[1].replace(/'/g, '"')) as string[];
        return {
          pyRoot: rootMatch?.[2] ?? (fsSync.existsSync(path.join(projectRoot, 'src')) ? 'src' : '.'),
          pytestTargets: extractPytestForwardArgs(parsedArgs)
        };
      } catch {
        return null;
      }
    }
  }
  if (args[0] === '-m' && args[1] === 'pytest') {
    return {
      pyRoot: fsSync.existsSync(path.join(projectRoot, 'src')) ? 'src' : '.',
      pytestTargets: extractPytestForwardArgs(args.slice(2))
    };
  }
  return null;
}

/**
 * Extracts Vitest target test paths when the configured runner invokes Vitest (`vitest run ...`).
 */
export function parseVitestRunnerConfig(
  binary: string,
  args: string[],
  projectRoot: string
): { vitestTargets: string[]; vitestNodePath: string } | null {
  const joined = `${binary} ${args.join(' ')}`.toLowerCase();
  if (!joined.includes('vitest')) return null;

  // Locate `vitest/dist/node.js` in projectRoot or up to 4 ancestor directories (monorepo support)
  let vitestNodePath: string | undefined;
  let cur = path.resolve(projectRoot);
  for (let depth = 0; depth < 5; depth++) {
    const cand = path.join(cur, 'node_modules', 'vitest', 'dist', 'node.js');
    if (fsSync.existsSync(cand)) {
      vitestNodePath = cand;
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  if (!vitestNodePath) return null;

  const runIdx = args.indexOf('run');
  const tail = runIdx >= 0 ? args.slice(runIdx + 1) : args.slice(1);
  const vitestTargets: string[] = [];
  for (let i = 0; i < tail.length; i++) {
    const tok = tail[i]!;
    if (tok === '--bail' || tok === '--pool' || tok === '--config' || tok === '-c' || tok === '--root') {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    vitestTargets.push(tok);
  }
  return { vitestTargets, vitestNodePath };
}

/**
 * Extracts Jest target test paths & programmatic `jest` entry when the runner invokes Jest.
 */
export function parseJestRunnerConfig(
  binary: string,
  args: string[],
  projectRoot: string
): { jestTargets: string[]; jestPkgPath: string } | null {
  const joined = `${binary} ${args.join(' ')}`.toLowerCase();
  if (!joined.includes('jest')) return null;

  let jestPkgPath: string | undefined;
  let cur = path.resolve(projectRoot);
  for (let depth = 0; depth < 5; depth++) {
    const cand = path.join(cur, 'node_modules', 'jest', 'build', 'index.js');
    if (fsSync.existsSync(cand)) {
      jestPkgPath = cand;
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  if (!jestPkgPath) return null;

  const jestTargets: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const tok = args[i]!;
    if (tok.includes('jest.js') || tok.includes('jest')) continue;
    if (tok === '--config' || tok === '-c' || tok === '--testPathPattern' || tok === '--env' || tok === '--testEnvironment') {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    jestTargets.push(tok);
  }
  return { jestTargets, jestPkgPath };
}

/**
 * Warm Single-Process In-Memory Jest Batch Runner:
 * Boots Node + Jest `runCLI` ONCE per worker with `runInBand: true, bail: 1, cache: true`,
 * keeping Jest's Haste map & transform cache hot across the entire mutant batch while clearing
 * Node's `require.cache` for the mutated file between iterations. Falls back cleanly on error.
 */
export async function runWarmJestBatch(input: {
  workerDir: string;
  jestPkgPath: string;
  jestTargets: string[];
  batch: WarmBatchItem[];
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<WarmBatchResultMap | null> {
  if (input.batch.length === 0) return new Map();
  const manifestPath = path.join(input.workerDir, '.conclave_warm_jest_batch.json');
  const scriptPath = path.join(input.workerDir, '.conclave_warm_jest_runner.cjs');

  const cjsScript = [
    'const fs = require("node:fs");',
    'const path = require("node:path");',
    'const { performance } = require("node:perf_hooks");',
    'const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));',
    'const jest = require(cfg.jestPkgPath);',
    '(async () => {',
    '  const baseCli = { _: cfg.jestTargets, runInBand: true, bail: 1, cache: true, coverage: false, silent: true, watch: false };',
    '  const baseRun = await jest.runCLI(baseCli, [cfg.workerDir]);',
    '  if (!baseRun?.results?.success) throw new Error("WARM_JEST_BASELINE_FAILED");',
    '  const results = [];',
    '  for (const item of cfg.batch) {',
    '    const absTarget = path.resolve(cfg.workerDir, item.filePath);',
    '    const t0 = performance.now();',
    '    try {',
    '      fs.writeFileSync(absTarget, item.mutatedContent, "utf8");',
    '      for (const k of Object.keys(require.cache)) {',
    '        if (k.startsWith(cfg.workerDir)) delete require.cache[k];',
    '      }',
    '      const r = await jest.runCLI(baseCli, [cfg.workerDir]);',
    '      results.push({ id: item.id, passed: Boolean(r?.results?.success), durationMs: Number((performance.now() - t0).toFixed(1)) });',
    '    } finally {',
    '      fs.writeFileSync(absTarget, item.origContent, "utf8");',
    '    }',
    '  }',
    '  process.exitCode = 0;',
    '  process.stdout.write("\\n__CONCLAVE_WARM_JEST_JSON__" + JSON.stringify(results) + "\\n");',
    '})().catch((err) => {',
    '  console.error(err);',
    '  process.exit(1);',
    '});'
  ].join('\n');

  await fs.writeFile(
    manifestPath,
    JSON.stringify({
      workerDir: input.workerDir,
      jestPkgPath: input.jestPkgPath,
      jestTargets: input.jestTargets,
      batch: input.batch
    }),
    'utf8'
  );
  await fs.writeFile(scriptPath, cjsScript, 'utf8');

  try {
    const { stdout } = await execFileAsync(process.execPath, [scriptPath, manifestPath], {
      cwd: input.workerDir,
      timeout: Math.max(input.timeoutMs * 3, input.batch.length * input.timeoutMs),
      env: buildScrubbedTestEnv(input.extraEnv),
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    });
    const marker = '__CONCLAVE_WARM_JEST_JSON__';
    const idx = stdout.lastIndexOf(marker);
    if (idx === -1) return null;
    const arr = JSON.parse(stdout.slice(idx + marker.length).trim()) as Array<{
      id: string;
      passed: boolean;
      durationMs: number;
    }>;
    const map: WarmBatchResultMap = new Map();
    for (const r of arr) {
      map.set(r.id, { passed: r.passed, durationMs: r.durationMs });
    }
    return map;
  } catch {
    return null;
  } finally {
    await fs.rm(manifestPath, { force: true }).catch(() => undefined);
    await fs.rm(scriptPath, { force: true }).catch(() => undefined);
  }
}

/**
 * Warm Single-Process Python `pytest` Batch Runner (`2.67x` faster on `itsdangerous`, ~92ms/fault).
 */
export async function runWarmPythonPytestBatch(input: {
  workerDir: string;
  pyBin: string;
  pyRoot: string;
  pytestTargets: string[];
  batch: WarmBatchItem[];
  timeoutMs: number;
  budgetMs?: number;
  extraEnv?: Record<string, string>;
}): Promise<WarmBatchResultMap | null> {
  if (input.batch.length === 0) return new Map();
  const manifestPath = path.join(input.workerDir, '.conclave_warm_batch.json');
  const scriptPath = path.join(input.workerDir, '.conclave_warm_runner.py');

  const pyScript = [
    'import contextlib, importlib, io, json, os, sys, time',
    'import pytest',
    'cfg = json.loads(open(sys.argv[1], "r", encoding="utf-8").read())',
    'py_root = os.path.abspath(cfg["pyRoot"])',
    'if py_root not in sys.path: sys.path.insert(0, py_root)',
    'ws_root = os.path.abspath(".")',
    'targets = cfg["pytestTargets"]',
    'base_args = ["-q", "-x", "--no-header", "-o", "addopts=", *targets]',
    'use_fork = hasattr(os, "fork") and os.name == "posix"',
    'def run_pytest_inproc():',
    '    buf = io.StringIO()',
    '    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):',
    '        return int(pytest.main(base_args))',
    'def run_pytest_forked():',
    '    pid = os.fork()',
    '    if pid == 0:',
    '        try:',
    '            rc = run_pytest_inproc()',
    '        except BaseException:',
    '            rc = 1',
    '        os._exit(0 if rc == 0 else 1)',
    '    _, status = os.waitpid(pid, 0)',
    '    return 0 if (os.WIFEXITED(status) and os.WEXITSTATUS(status) == 0) else 1',
    'def purge_local_modules():',
    '    for name, mod in list(sys.modules.items()):',
    '        mfile = getattr(mod, "__file__", None)',
    '        if mfile and os.path.abspath(mfile).startswith(ws_root):',
    '            sys.modules.pop(name, None)',
    '    importlib.invalidate_caches()',
    '# Warm baseline parity sanity check (never produce false KILLED on broken reload / collection!)',
    'if use_fork:',
    '    if run_pytest_forked() != 0:',
    '        sys.exit(2)',
    'else:',
    '    if run_pytest_inproc() != 0:',
    '        sys.exit(2)',
    '    purge_local_modules()',
    '    if run_pytest_inproc() != 0:',
    '        sys.exit(2)',
    'results = []',
    'budget_sec = max(0.0, float(cfg.get("budgetMs") or 0) / 1000.0)',
    'batch_start = time.monotonic()',
    'for idx_item, item in enumerate(cfg["batch"]):',
    '    if idx_item > 0 and budget_sec > 0.0 and (time.monotonic() - batch_start) >= budget_sec:',
    '        break',
    '    rel = item["filePath"]',
    '    target_abs = os.path.abspath(rel)',
    '    t0 = time.perf_counter()',
    '    try:',
    '        with open(target_abs, "w", encoding="utf-8", newline="") as f:',
    '            f.write(item["mutatedContent"])',
    '        if use_fork:',
    '            rc = run_pytest_forked()',
    '        else:',
    '            purge_local_modules()',
    '            rc = run_pytest_inproc()',
    '        dur = round((time.perf_counter() - t0) * 1000.0, 1)',
    '        results.append({"id": item["id"], "passed": rc == 0, "durationMs": dur})',
    '    finally:',
    '        with open(target_abs, "w", encoding="utf-8", newline="") as f:',
    '            f.write(item["origContent"])',
    '        if not use_fork:',
    '            purge_local_modules()',
    'print("__CONCLAVE_WARM_JSON__" + json.dumps(results))'
  ].join('\n');

  await fs.writeFile(
    manifestPath,
    JSON.stringify({
      pyRoot: input.pyRoot,
      pytestTargets: input.pytestTargets,
      budgetMs: input.budgetMs ?? 0,
      batch: input.batch
    }),
    'utf8'
  );
  await fs.writeFile(scriptPath, pyScript, 'utf8');

  try {
    const { stdout } = await execFileAsync(input.pyBin, [scriptPath, manifestPath], {
      cwd: input.workerDir,
      timeout: Math.max(input.timeoutMs * 2, input.batch.length * input.timeoutMs),
      env: buildScrubbedTestEnv(input.extraEnv),
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    });
    const marker = '__CONCLAVE_WARM_JSON__';
    const idx = stdout.lastIndexOf(marker);
    if (idx === -1) return null;
    const arr = JSON.parse(stdout.slice(idx + marker.length).trim()) as Array<{
      id: string;
      passed: boolean;
      durationMs: number;
    }>;
    const map: WarmBatchResultMap = new Map();
    for (const r of arr) {
      map.set(r.id, { passed: r.passed, durationMs: r.durationMs });
    }
    return map;
  } catch {
    return null;
  } finally {
    await fs.rm(manifestPath, { force: true }).catch(() => undefined);
    await fs.rm(scriptPath, { force: true }).catch(() => undefined);
  }
}

/**
 * Warm Single-Process In-Memory Vitest (`vmThreads`) Batch Runner:
 * Boots Vitest + Vite ONCE per worker, verifies warm baseline, then loops over every mutant in
 * the batch by writing the mutated file, invalidating Vite's module graph & `vitenode.fetchCache`,
 * and re-running the targeted test specs in-memory (~280-350ms/mutant vs 3,000-7,000ms cold!).
 * Automatically returns `null` so the caller safely falls back to subprocess Vitest if anything fails.
 */
export async function runWarmVitestBatch(input: {
  workerDir: string;
  vitestNodePath: string;
  vitestTargets: string[];
  batch: WarmBatchItem[];
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<WarmBatchResultMap | null> {
  if (input.batch.length === 0) return new Map();
  const manifestPath = path.join(input.workerDir, '.conclave_warm_vitest_batch.json');
  const scriptPath = path.join(input.workerDir, '.conclave_warm_vitest_runner.mjs');

  const jsScript = [
    'import fs from "node:fs/promises";',
    'import path from "node:path";',
    'import { performance } from "node:perf_hooks";',
    'import { pathToFileURL } from "node:url";',
    '',
    'const cfg = JSON.parse(await fs.readFile(process.argv[2], "utf8"));',
    'const { createVitest, version: vitestVersion } = await import(pathToFileURL(cfg.vitestNodePath).href);',
    'const majorVer = Number.parseInt(String(vitestVersion ?? "3").split(".")[0] ?? "3", 10) || 3;',
    'const runWithPool = async (poolName) => {',
    '  const poolCfg = majorVer >= 4',
    '    ? { pool: poolName, maxWorkers: 1 }',
    '    : { pool: poolName, poolOptions: poolName === "vmThreads" ? { vmThreads: { singleThread: true } } : { threads: { singleThread: true } } };',
    '  const vitest = await createVitest("test", {',
    '    root: cfg.workerDir,',
    '    watch: false,',
    '    bail: 1,',
    '    ...poolCfg,',
    '    fileParallelism: false,',
    '    reporters: [{ onInit() {} }],',
    '    silent: true',
    '  });',
    '  try {',
    '    await vitest.init();',
    '    const specs = await vitest.globTestSpecifications(cfg.vitestTargets.length > 0 ? cfg.vitestTargets : undefined);',
    '    if (!specs || specs.length === 0) throw new Error("NO_SPECS_MATCHED");',
    '    const baseRes = await vitest.runTestSpecifications(specs);',
    '    const baseFailed = !baseRes.testModules.length || baseRes.testModules.some((tm) => !tm.ok()) || (baseRes.unhandledErrors?.length ?? 0) > 0;',
    '    if (baseFailed) throw new Error("WARM_BASELINE_FAILED");',
    '    const results = [];',
    '    for (const item of cfg.batch) {',
    '      const absTarget = path.resolve(cfg.workerDir, item.filePath);',
    '      const normTarget = absTarget.replace(/\\\\/g, "/");',
    '      const t0 = performance.now();',
    '      try {',
    '        await fs.writeFile(absTarget, item.mutatedContent, "utf8");',
    '        vitest.state.clearErrors();',
    '        vitest.invalidateFile(normTarget);',
    '        for (const p of vitest.projects) {',
    '          p.vitenode?.fetchCache?.clear?.();',
    '        }',
    '        const res = await vitest.runTestSpecifications(specs, true);',
    '        const failed = res.testModules.some((tm) => !tm.ok()) || (res.unhandledErrors?.length ?? 0) > 0;',
    '        results.push({ id: item.id, passed: !failed, durationMs: Number((performance.now() - t0).toFixed(1)) });',
    '      } finally {',
    '        await fs.writeFile(absTarget, item.origContent, "utf8");',
    '      }',
    '    }',
    '    return results;',
    '  } finally {',
    '    await vitest.close().catch(() => undefined);',
    '  }',
    '};',
    '',
    'let results;',
    'try {',
    '  results = await runWithPool("vmThreads");',
    '} catch {',
    '  results = await runWithPool("threads");',
    '}',
    'process.exitCode = 0;',
    'process.stdout.write("\\n__CONCLAVE_WARM_VITEST_JSON__" + JSON.stringify(results) + "\\n");'
  ].join('\n');

  await fs.writeFile(
    manifestPath,
    JSON.stringify({
      workerDir: input.workerDir,
      vitestNodePath: input.vitestNodePath,
      vitestTargets: input.vitestTargets,
      batch: input.batch
    }),
    'utf8'
  );
  await fs.writeFile(scriptPath, jsScript, 'utf8');

  try {
    const { stdout } = await execFileAsync(process.execPath, [scriptPath, manifestPath], {
      cwd: input.workerDir,
      timeout: Math.max(input.timeoutMs * 3, input.batch.length * input.timeoutMs),
      env: buildScrubbedTestEnv(input.extraEnv),
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    });
    const marker = '__CONCLAVE_WARM_VITEST_JSON__';
    const idx = stdout.lastIndexOf(marker);
    if (idx === -1) return null;
    const arr = JSON.parse(stdout.slice(idx + marker.length).trim()) as Array<{
      id: string;
      passed: boolean;
      durationMs: number;
    }>;
    const map: WarmBatchResultMap = new Map();
    for (const r of arr) {
      map.set(r.id, { passed: r.passed, durationMs: r.durationMs });
    }
    return map;
  } catch {
    return null;
  } finally {
    await fs.rm(manifestPath, { force: true }).catch(() => undefined);
    await fs.rm(scriptPath, { force: true }).catch(() => undefined);
  }
}
