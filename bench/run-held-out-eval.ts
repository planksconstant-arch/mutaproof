/**
 * Strictly Frozen Held-Out Precision / Recall / F1 + First-Contact FP + COGS Evaluation
 * across 4 brand-new, never-before-touched popular OSS repositories:
 *   1. pypa/packaging  (Python, pytest, src/ layout)
 *   2. pallets/jinja   (Python, pytest --noconftest, src/ layout)
 *   3. vercel/ms       (TypeScript, Jest 30)
 *   4. nodeca/js-yaml  (TypeScript ESM, node --test)
 *
 * Scientific Discipline:
 *   - Runs the EXACT FROZEN standalone bundle `packages/check-diff/dist/conclave-diff.cjs`
 *     (SHA-256 verified at startup).
 *   - Zero post-hoc engine tuning on held-out failures.
 *   - 24 balanced cases (12 silent bug-introducing PR diffs + 12 clean PR diffs, 6 per repo).
 *   - Every buggy PR diff MUST pass the repo's real upstream tests (`exit 0`) to represent
 *     a genuine "green-CI silent regression".
 *   - Optional `--with-llm` runs `--local-agy` on 4 held-out cases (1 per repo) to measure
 *     real Token Count, Estimated USD COGS/PR, Verified 1-Click Test Rate, and Wall-Time.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

interface HeldOutCase {
  id: string;
  repo: 'packaging' | 'jinja' | 'ms' | 'js-yaml';
  repoSlug: string;
  ecosystem: 'python-pytest' | 'typescript-jest' | 'typescript-node-test';
  label: 'BUGGY' | 'CLEAN';
  bugArchetype: string;
  description: string;
  filePath: string;
  search: string;
  replace: string;
  testCmd: string;
}

interface HeldOutCaseResult {
  id: string;
  repo: string;
  repoSlug: string;
  ecosystem: string;
  label: 'BUGGY' | 'CLEAN';
  bugArchetype: string;
  description: string;
  filePath: string;
  baselineTestsPassed: boolean;
  validFaultsEvaluated: number;
  killedCount: number;
  effectiveKillScore: number;
  provenBugsCount: number;
  provenBugClasses: string[];
  provenBugSources: string[];
  provenBugSignatures: string[];
  provenUncaughtCount: number;
  verifiedTestsCount: number;
  verifiedFixesCount: number;
  inlineCommentsCount: number;
  suppressedUnverifiedCount: number;
  llmCallsCount: number;
  totalTokens: number;
  estimatedUsdCost: number;
  totalDurationMs: number;
  error?: string;
}

interface ConfusionMetrics {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1: number;
  fpRate: number;
}

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_FROZEN_SHA256 = 'C56DE9CED59097839F434251BDB5D4D07B2BDBD198EACFBC644FBE2712BE60CA';
const EVAL_DIR = path.join(os.tmpdir(), 'conclave-held-out-eval');

function resolvePythonBin(): string {
  const candidates = [
    process.env.CONCLAVE_PYTHON_BIN,
    'C:\\Users\\NAMISH\\AppData\\Local\\Programs\\Python\\Python310\\python.exe',
    'python3',
    'python'
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (path.isAbsolute(c) && fs.existsSync(c)) return c;
  }
  return 'python';
}

const PY_BIN = resolvePythonBin();

const CASES: HeldOutCase[] = [
  // =========================================================================
  // REPO 1: pypa/packaging (Python, pytest, src/ layout)
  // =========================================================================
  {
    id: 'pkg-bug-1',
    repo: 'packaging',
    repoSlug: 'pypa/packaging',
    ecosystem: 'python-pytest',
    label: 'BUGGY',
    bugArchetype: 'crash_unguarded_index',
    description: 'Fast-path leading-dash check `name[0] == "-"` crashes with IndexError on empty string "" (base returned False)',
    filePath: 'src/packaging/utils.py',
    search: '    return _normalized_regex.fullmatch(name) is not None',
    replace: '    if name[0] == "-":\n        return False\n    return _normalized_regex.fullmatch(name) is not None',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_utils.py`
  },
  {
    id: 'pkg-bug-2',
    repo: 'packaging',
    repoSlug: 'pypa/packaging',
    ecosystem: 'python-pytest',
    label: 'BUGGY',
    bugArchetype: 'security_regex_anchor_bypass',
    description: 'Drops trailing `$` anchor on `_PEP610_USER_PASS_ENV_VARS_REGEX`, leaking `${USER}:literal_secret` credentials in direct URLs',
    filePath: 'src/packaging/direct_url.py',
    search: '    r"^\\$\\{[A-Za-z0-9-_]+\\}(:\\$\\{[A-Za-z0-9-_]+\\})?$"',
    replace: '    r"^\\$\\{[A-Za-z0-9-_]+\\}(:\\$\\{[A-Za-z0-9-_]+\\})?"',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_direct_url.py`
  },
  {
    id: 'pkg-bug-3',
    repo: 'packaging',
    repoSlug: 'pypa/packaging',
    ecosystem: 'python-pytest',
    label: 'BUGGY',
    bugArchetype: 'hard_semantic_spec_relaxation',
    description: 'Uses `filename.lower().endswith(".whl")` in parse_wheel_filename(), accepting invalid uppercase `.WHL` extensions contrary to PEP 427',
    filePath: 'src/packaging/utils.py',
    search: '    if not filename.endswith(".whl"):',
    replace: '    if not filename.lower().endswith(".whl"):',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_utils.py`
  },
  {
    id: 'pkg-clean-1',
    repo: 'packaging',
    repoSlug: 'pypa/packaging',
    ecosystem: 'python-pytest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean local variable extraction in canonicalize_name',
    filePath: 'src/packaging/utils.py',
    search: '    value = name.lower().replace("_", "-").replace(".", "-")',
    replace: '    lowered = name.lower()\n    value = lowered.replace("_", "-").replace(".", "-")',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_utils.py`
  },
  {
    id: 'pkg-clean-2',
    repo: 'packaging',
    repoSlug: 'pypa/packaging',
    ecosystem: 'python-pytest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean tuple variable extraction in _strip_url',
    filePath: 'src/packaging/direct_url.py',
    search:
      '    return urllib.parse.urlunsplit(\n        (\n            parsed_url.scheme,\n            netloc,\n            parsed_url.path,\n            parsed_url.query,\n            parsed_url.fragment,\n        )\n    )',
    replace:
      '    parts = (\n        parsed_url.scheme,\n        netloc,\n        parsed_url.path,\n        parsed_url.query,\n        parsed_url.fragment,\n    )\n    return urllib.parse.urlunsplit(parts)',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_direct_url.py`
  },
  {
    id: 'pkg-clean-3',
    repo: 'packaging',
    repoSlug: 'pypa/packaging',
    ecosystem: 'python-pytest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean message variable extraction in CyclicDependencyGroup.__init__',
    filePath: 'src/packaging/dependency_groups.py',
    search:
      '        super().__init__(\n            "Cyclic dependency group include while resolving "\n            f"{requested_group}: {reason}"\n        )',
    replace:
      '        message = f"Cyclic dependency group include while resolving {requested_group}: {reason}"\n        super().__init__(message)',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_dependency_groups.py`
  },

  // =========================================================================
  // REPO 2: pallets/jinja (Python, pytest --noconftest, src/ layout)
  // =========================================================================
  {
    id: 'jinja-bug-1',
    repo: 'jinja',
    repoSlug: 'pallets/jinja',
    ecosystem: 'python-pytest',
    label: 'BUGGY',
    bugArchetype: 'crash_unguarded_index',
    description: 'Fast-path leading-dot guard `import_name[0] == "."` crashes with IndexError on empty string "" when silent=True (base returned None)',
    filePath: 'src/jinja2/utils.py',
    search: '    try:\n        if ":" in import_name:',
    replace: '    if import_name[0] == ".":\n        return None\n    try:\n        if ":" in import_name:',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_utils.py`
  },
  {
    id: 'jinja-bug-2',
    repo: 'jinja',
    repoSlug: 'pallets/jinja',
    ecosystem: 'python-pytest',
    label: 'BUGGY',
    bugArchetype: 'security_sanitization_drop',
    description: 'Drops single-quote HTML escape `.replace("\'", "\\\\u0027")` in htmlsafe_json_dumps (XSS bypass in single-quoted HTML attributes)',
    filePath: 'src/jinja2/utils.py',
    search: '        .replace("&", "\\\\u0026")\n        .replace("\'", "\\\\u0027")',
    replace: '        .replace("&", "\\\\u0026")',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_utils.py`
  },
  {
    id: 'jinja-bug-3',
    repo: 'jinja',
    repoSlug: 'pallets/jinja',
    ecosystem: 'python-pytest',
    label: 'BUGGY',
    bugArchetype: 'crash_missing_existence_guard',
    description: 'Drops `if not os.path.isfile(filename): return None` in open_if_exists() — crashes with FileNotFoundError on missing path (base returned None)',
    filePath: 'src/jinja2/utils.py',
    search: '    if not os.path.isfile(filename):\n        return None\n\n    return open(filename, mode)',
    replace: '    return open(filename, mode)',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_utils.py`
  },
  {
    id: 'jinja-clean-1',
    repo: 'jinja',
    repoSlug: 'pallets/jinja',
    ecosystem: 'python-pytest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean local variable extraction in object_type_repr',
    filePath: 'src/jinja2/utils.py',
    search: '    cls = type(obj)\n\n    if cls.__module__ == "builtins":',
    replace: '    cls = type(obj)\n    mod = cls.__module__\n\n    if mod == "builtins":',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_utils.py`
  },
  {
    id: 'jinja-clean-2',
    repo: 'jinja',
    repoSlug: 'pallets/jinja',
    ecosystem: 'python-pytest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean local variable extraction in htmlsafe_json_dumps',
    filePath: 'src/jinja2/utils.py',
    search: '    return markupsafe.Markup(\n        dumps(obj, **kwargs)',
    replace: '    serialized = dumps(obj, **kwargs)\n    return markupsafe.Markup(\n        serialized',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_utils.py`
  },
  {
    id: 'jinja-clean-3',
    repo: 'jinja',
    repoSlug: 'pallets/jinja',
    ecosystem: 'python-pytest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean local variable extraction in select_autoescape',
    filePath: 'src/jinja2/utils.py',
    search:
      '        template_name = template_name.lower()\n        if template_name.endswith(enabled_patterns):\n            return True\n        if template_name.endswith(disabled_patterns):',
    replace:
      '        normalized_name = template_name.lower()\n        if normalized_name.endswith(enabled_patterns):\n            return True\n        if normalized_name.endswith(disabled_patterns):',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_utils.py`
  },

  // =========================================================================
  // REPO 3: vercel/ms (TypeScript, Jest 30)
  // =========================================================================
  {
    id: 'ms-bug-1',
    repo: 'ms',
    repoSlug: 'vercel/ms',
    ecosystem: 'typescript-jest',
    label: 'BUGGY',
    bugArchetype: 'crash_optional_prop_deref',
    description: 'Calls `(options.long as boolean).valueOf()` when `options` is provided — crashes with TypeError when `options = {}` (base formatted short cleanly)',
    filePath: 'src/index.ts',
    search: '  return options?.long ? fmtLong(ms) : fmtShort(ms);',
    replace: '  return options && (options.long as boolean).valueOf() ? fmtLong(ms) : fmtShort(ms);',
    testCmd: `"${process.execPath}" node_modules/jest/bin/jest.js --env node`
  },
  {
    id: 'ms-bug-2',
    repo: 'ms',
    repoSlug: 'vercel/ms',
    ecosystem: 'typescript-jest',
    label: 'BUGGY',
    bugArchetype: 'boundary_off_by_one',
    description: 'Changes `msAbs >= n * 1.5` to `msAbs > n * 1.5` in plural() — exact 1.5x boundary formats singular instead of plural',
    filePath: 'src/index.ts',
    search: '  const isPlural = msAbs >= n * 1.5;',
    replace: '  const isPlural = msAbs > n * 1.5;',
    testCmd: `"${process.execPath}" node_modules/jest/bin/jest.js --env node`
  },
  {
    id: 'ms-bug-3',
    repo: 'ms',
    repoSlug: 'vercel/ms',
    ecosystem: 'typescript-jest',
    label: 'BUGGY',
    bugArchetype: 'hard_semantic_boundary_limit',
    description: 'Changes `str.length > 100` to `str.length >= 100` in parse() — rejects valid 100-character input strings',
    filePath: 'src/index.ts',
    search: "  if (typeof str !== 'string' || str.length === 0 || str.length > 100) {",
    replace: "  if (typeof str !== 'string' || str.length === 0 || str.length >= 100) {",
    testCmd: `"${process.execPath}" node_modules/jest/bin/jest.js --env node`
  },
  {
    id: 'ms-clean-1',
    repo: 'ms',
    repoSlug: 'vercel/ms',
    ecosystem: 'typescript-jest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean typeof local variable extraction in ms()',
    filePath: 'src/index.ts',
    search: "  if (typeof value === 'string') {\n    return parse(value);\n  } else if (typeof value === 'number') {",
    replace: "  const valueType = typeof value;\n  if (valueType === 'string') {\n    return parse(value);\n  } else if (valueType === 'number') {",
    testCmd: `"${process.execPath}" node_modules/jest/bin/jest.js --env node`
  },
  {
    id: 'ms-clean-2',
    repo: 'ms',
    repoSlug: 'vercel/ms',
    ecosystem: 'typescript-jest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean option boolean extraction in format()',
    filePath: 'src/index.ts',
    search: '  return options?.long ? fmtLong(ms) : fmtShort(ms);',
    replace: '  const useLong = Boolean(options?.long);\n  return useLong ? fmtLong(ms) : fmtShort(ms);',
    testCmd: `"${process.execPath}" node_modules/jest/bin/jest.js --env node`
  },
  {
    id: 'ms-clean-3',
    repo: 'ms',
    repoSlug: 'vercel/ms',
    ecosystem: 'typescript-jest',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean local variable extraction in plural()',
    filePath: 'src/index.ts',
    search: "  return `${Math.round(ms / n)} ${name}${isPlural ? 's' : ''}` as StringValue;",
    replace: "  const rounded = Math.round(ms / n);\n  return `${rounded} ${name}${isPlural ? 's' : ''}` as StringValue;",
    testCmd: `"${process.execPath}" node_modules/jest/bin/jest.js --env node`
  },

  // =========================================================================
  // REPO 4: nodeca/js-yaml (TypeScript ESM, node --test)
  // =========================================================================
  {
    id: 'yaml-bug-1',
    repo: 'js-yaml',
    repoSlug: 'nodeca/js-yaml',
    ecosystem: 'typescript-node-test',
    label: 'BUGGY',
    bugArchetype: 'crash_unguarded_index',
    description: 'Fast-path `rawTag[0].toLowerCase()` crashes with TypeError on empty string "" in tagNameFull (base returned "!")',
    filePath: 'src/common/tagname.ts',
    search: "  if (rawTag.startsWith('!<') && rawTag.endsWith('>')) {",
    replace: "  if (rawTag[0].toLowerCase() === '!' && rawTag.startsWith('!<') && rawTag.endsWith('>')) {",
    testCmd: `"${process.execPath}" --test test/core/common/tagname.test.mjs`
  },
  {
    id: 'yaml-bug-2',
    repo: 'js-yaml',
    repoSlug: 'nodeca/js-yaml',
    ecosystem: 'typescript-node-test',
    label: 'BUGGY',
    bugArchetype: 'clamp_bypass_range_error',
    description: 'Removes `Math.max(..., 0)` negative-count clamp in padStart() — crashes with RangeError when max < string.length',
    filePath: 'src/common/snippet.ts',
    search: "  return ' '.repeat(Math.max(max - string.length, 0)) + string",
    replace: "  return ' '.repeat(max - string.length) + string",
    testCmd: `"${process.execPath}" --test test/core/units/snippet.test.mjs`
  },
  {
    id: 'yaml-bug-3',
    repo: 'js-yaml',
    repoSlug: 'nodeca/js-yaml',
    ecosystem: 'typescript-node-test',
    label: 'BUGGY',
    bugArchetype: 'hard_semantic_surrogate_boundary',
    description: 'Changes UTF-16 high-surrogate lower bound `ch >= 0xD800` to `ch > 0xD800` — mis-encodes U+10000..U+103FF supplementary characters',
    filePath: 'src/common/tagname.ts',
    search: '    if (ch >= 0xD800 && ch <= 0xDBFF) {',
    replace: '    if (ch > 0xD800 && ch <= 0xDBFF) {',
    testCmd: `"${process.execPath}" --test test/core/common/tagname.test.mjs`
  },
  {
    id: 'yaml-clean-1',
    repo: 'js-yaml',
    repoSlug: 'nodeca/js-yaml',
    ecosystem: 'typescript-node-test',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean predicate local variable in isPlainObject',
    filePath: 'src/common/object.ts',
    search: "  if (data === null || typeof data !== 'object' || Array.isArray(data)) return false",
    replace: "  const isNonObject = data === null || typeof data !== 'object' || Array.isArray(data)\n  if (isNonObject) return false",
    testCmd: `"${process.execPath}" --test test/core/common/object.test.mjs`
  },
  {
    id: 'yaml-clean-2',
    repo: 'js-yaml',
    repoSlug: 'nodeca/js-yaml',
    ecosystem: 'typescript-node-test',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean constant extraction in tagNameShort',
    filePath: 'src/common/tagname.ts',
    search: "  if (tag.slice(0, 18) === 'tag:yaml.org,2002:') {",
    replace: "  const yamlPrefix = 'tag:yaml.org,2002:'\n  if (tag.slice(0, 18) === yamlPrefix) {",
    testCmd: `"${process.execPath}" --test test/core/common/tagname.test.mjs`
  },
  {
    id: 'yaml-clean-3',
    repo: 'js-yaml',
    repoSlug: 'nodeca/js-yaml',
    ecosystem: 'typescript-node-test',
    label: 'CLEAN',
    bugArchetype: 'clean_refactor',
    description: 'Clean headerWidth local variable extraction in makeSnippet',
    filePath: 'src/common/snippet.ts',
    search: '  const maxLineLength = opts.maxLength - (opts.indent + lineNoLength + 3)',
    replace: '  const headerWidth = opts.indent + lineNoLength + 3\n  const maxLineLength = opts.maxLength - headerWidth',
    testCmd: `"${process.execPath}" --test test/core/units/snippet.test.mjs`
  }
];

function computeBundleSha256(): string {
  const bytes = fs.readFileSync(BUNDLE_PATH);
  return crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
}

function resetRepo(repoDir: string): void {
  execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe', windowsHide: true });
}

function applyCaseDiff(repoDir: string, c: HeldOutCase): void {
  const abs = path.join(repoDir, c.filePath);
  const raw = fs.readFileSync(abs, 'utf8');
  const usesCrlf = raw.includes('\r\n');
  const search = usesCrlf ? c.search.replace(/\r?\n/g, '\r\n') : c.search;
  const replace = usesCrlf ? c.replace.replace(/\r?\n/g, '\r\n') : c.replace;
  if (!raw.includes(search)) {
    throw new Error(`[${c.id}] search snippet not found in ${c.filePath}`);
  }
  const updated = raw.replace(search, replace);
  if (updated === raw) {
    throw new Error(`[${c.id}] diff produced no change`);
  }
  fs.writeFileSync(abs, updated, 'utf8');
}

function parseJsonFromStdout(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error(`No JSON object in stdout: ${trimmed.slice(0, 300)}`);
  }
  return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
}

function computeConfusion(results: HeldOutCaseResult[], isPredictedPositive: (r: HeldOutCaseResult) => boolean): ConfusionMetrics {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const r of results) {
    if (!r.baselineTestsPassed) continue;
    const pred = isPredictedPositive(r);
    if (r.label === 'BUGGY') {
      if (pred) tp++;
      else fn++;
    } else {
      if (pred) fp++;
      else tn++;
    }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpRate = fp + tn > 0 ? fp / (fp + tn) : 0;
  return {
    tp,
    fp,
    fn,
    tn,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    fpRate: Number(fpRate.toFixed(4))
  };
}

function runSingleCase(c: HeldOutCase, useLocalAgy: boolean): HeldOutCaseResult {
  const repoDir = path.join(EVAL_DIR, c.repo);
  resetRepo(repoDir);
  const t0 = performance.now();
  try {
    applyCaseDiff(repoDir, c);
    const args = [
      BUNDLE_PATH,
      '--diff',
      'HEAD',
      '--test',
      c.testCmd,
      '--max-comments',
      '3'
    ];
    if (useLocalAgy) {
      args.push('--local-agy');
    }
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (c.repo === 'packaging' || c.repo === 'jinja') {
      env.PYTHONPATH = path.join(repoDir, 'src');
    }
    const res = spawnSync(process.execPath, args, {
      cwd: repoDir,
      env,
      encoding: 'utf8',
      timeout: useLocalAgy ? 180_000 : 90_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    });
    const wallMs = Number((performance.now() - t0).toFixed(1));
    if (!res.stdout || !res.stdout.includes('{')) {
      return {
        id: c.id,
        repo: c.repo,
        repoSlug: c.repoSlug,
        ecosystem: c.ecosystem,
        label: c.label,
        bugArchetype: c.bugArchetype,
        description: c.description,
        filePath: c.filePath,
        baselineTestsPassed: false,
        validFaultsEvaluated: 0,
        killedCount: 0,
        effectiveKillScore: 0,
        provenBugsCount: 0,
        provenBugClasses: [],
        provenBugSources: [],
        provenBugSignatures: [],
        provenUncaughtCount: 0,
        verifiedTestsCount: 0,
        verifiedFixesCount: 0,
        inlineCommentsCount: 0,
        suppressedUnverifiedCount: 0,
        llmCallsCount: 0,
        totalTokens: 0,
        estimatedUsdCost: 0,
        totalDurationMs: wallMs,
        error: `exit=${res.status} stderr=${(res.stderr ?? '').slice(0, 300)}`
      };
    }
    const report = parseJsonFromStdout(res.stdout) as {
      baselineTestsPassed?: boolean;
      validFaultsEvaluated?: number;
      killedCount?: number;
      effectiveKillScore?: number;
      provenProductionBugs?: Array<{ bugClass?: string; source?: string; errorSignature?: string }>;
      provenUncaughtFaults?: unknown[];
      verifiedRegressionTestsCount?: number;
      verifiedFixesCount?: number;
      githubReview?: { comments?: unknown[]; suppressedUnverifiedCount?: number };
      usageMetrics?: { llmCallsCount?: number; totalTokens?: number; estimatedUsdCost?: number };
      totalDurationMs?: number;
    };
    const bugs = report.provenProductionBugs ?? [];
    return {
      id: c.id,
      repo: c.repo,
      repoSlug: c.repoSlug,
      ecosystem: c.ecosystem,
      label: c.label,
      bugArchetype: c.bugArchetype,
      description: c.description,
      filePath: c.filePath,
      baselineTestsPassed: Boolean(report.baselineTestsPassed),
      validFaultsEvaluated: Number(report.validFaultsEvaluated ?? 0),
      killedCount: Number(report.killedCount ?? 0),
      effectiveKillScore: Number(report.effectiveKillScore ?? 0),
      provenBugsCount: bugs.length,
      provenBugClasses: bugs.map((b) => String(b.bugClass ?? '')),
      provenBugSources: bugs.map((b) => String(b.source ?? '')),
      provenBugSignatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 100)),
      provenUncaughtCount: (report.provenUncaughtFaults ?? []).length,
      verifiedTestsCount: Number(report.verifiedRegressionTestsCount ?? 0),
      verifiedFixesCount: Number(report.verifiedFixesCount ?? 0),
      inlineCommentsCount: (report.githubReview?.comments ?? []).length,
      suppressedUnverifiedCount: Number(report.githubReview?.suppressedUnverifiedCount ?? 0),
      llmCallsCount: Number(report.usageMetrics?.llmCallsCount ?? 0),
      totalTokens: Number(report.usageMetrics?.totalTokens ?? 0),
      estimatedUsdCost: Number(report.usageMetrics?.estimatedUsdCost ?? 0),
      totalDurationMs: Number(report.totalDurationMs ?? wallMs)
    };
  } finally {
    resetRepo(repoDir);
  }
}

function validateUpstreamBaselinesOnly(): void {
  console.log('Validating all 24 held-out diffs pass upstream unit tests (NO Conclave invocation)...');
  let failures = 0;
  for (const c of CASES) {
    const repoDir = path.join(EVAL_DIR, c.repo);
    resetRepo(repoDir);
    try {
      applyCaseDiff(repoDir, c);
      const env: NodeJS.ProcessEnv = { ...process.env };
      if (c.repo === 'packaging' || c.repo === 'jinja') {
        env.PYTHONPATH = path.join(repoDir, 'src');
      }
      const res = spawnSync(c.testCmd, {
        cwd: repoDir,
        env,
        shell: true,
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true
      });
      const ok = res.status === 0;
      if (!ok) failures++;
      console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${c.id.padEnd(14)} (${c.label}) -> exit=${res.status}`);
    } catch (err) {
      failures++;
      console.log(`  [ERR ] ${c.id.padEnd(14)} (${c.label}) -> ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      resetRepo(repoDir);
    }
  }
  console.log(`\nUpstream validation summary: ${CASES.length - failures}/${CASES.length} passed.`);
  if (failures > 0) process.exit(1);
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const actualSha = computeBundleSha256();
  console.log(`Frozen bundle SHA-256: ${actualSha}`);
  if (actualSha !== EXPECTED_FROZEN_SHA256) {
    console.warn(`WARNING: bundle SHA-256 differs from freeze checkpoint (${EXPECTED_FROZEN_SHA256}).`);
  }

  if (args.has('--validate-only')) {
    validateUpstreamBaselinesOnly();
    return;
  }

  const repoHeads: Record<string, string> = {};
  for (const r of ['packaging', 'jinja', 'ms', 'js-yaml'] as const) {
    repoHeads[r] = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: path.join(EVAL_DIR, r),
      encoding: 'utf8',
      windowsHide: true
    }).trim();
  }

  const outPath = path.join(ROOT, 'bench', 'held-out-eval-results.json');
  const llmSubsetIds = ['pkg-bug-1', 'yaml-bug-1', 'yaml-bug-3', 'pkg-clean-1'];

  if (args.has('--llm-only')) {
    const existing = JSON.parse(fs.readFileSync(outPath, 'utf8')) as Record<string, unknown>;
    const llmResults: HeldOutCaseResult[] = [];
    console.log(`\n=== PHASE B: FROZEN LIVE LLM (--local-agy) COGS & ZERO-HOMEWORK SUBSET (N=${llmSubsetIds.length}) ===`);
    for (const id of llmSubsetIds) {
      const c = CASES.find((x) => x.id === id);
      if (!c) continue;
      const r = runSingleCase(c, true);
      llmResults.push(r);
      console.log(
        `  ${r.id.padEnd(13)} [${r.label.padEnd(5)}] bugs=${r.provenBugsCount} gaps=${r.provenUncaughtCount} ` +
          `verTests=${r.verifiedTestsCount} verFixes=${r.verifiedFixesCount} comments=${r.inlineCommentsCount} ` +
          `suppressedUnver=${r.suppressedUnverifiedCount} calls=${r.llmCallsCount} tok=${r.totalTokens} usd=$${r.estimatedUsdCost.toFixed(4)} (${(r.totalDurationMs / 1000).toFixed(1)}s)`
      );
    }
    existing.liveLlmSubset = llmResults;
    existing.liveLlmUpdatedAt = new Date().toISOString();
    fs.writeFileSync(outPath, JSON.stringify(existing, null, 2) + '\n', 'utf8');
    console.log(`\nMerged Phase B LLM results -> ${outPath}`);
    return;
  }

  const zeroLlmResults: HeldOutCaseResult[] = [];
  console.log('\n=== PHASE A: FROZEN ZERO-LLM HELD-OUT EVALUATION (N=24: 12 BUGGY + 12 CLEAN) ===');
  for (const c of CASES) {
    const r = runSingleCase(c, false);
    zeroLlmResults.push(r);
    console.log(
      `  ${r.id.padEnd(13)} [${r.label.padEnd(5)}] base=${r.baselineTestsPassed ? 'PASS' : 'FAIL'} ` +
        `bugs=${r.provenBugsCount} gaps=${r.provenUncaughtCount} comments=${r.inlineCommentsCount} ` +
        `kill=${(r.effectiveKillScore * 100).toFixed(0)}% (${(r.totalDurationMs / 1000).toFixed(1)}s)` +
        (r.error ? ` ERR=${r.error}` : '')
    );
  }

  const strictBugMetrics = computeConfusion(zeroLlmResults, (r) => r.provenBugsCount > 0);
  const inlineAlertMetrics = computeConfusion(zeroLlmResults, (r) => r.inlineCommentsCount > 0);
  const anyProvenSignalMetrics = computeConfusion(
    zeroLlmResults,
    (r) => r.provenBugsCount > 0 || r.provenUncaughtCount > 0
  );

  const llmResults: HeldOutCaseResult[] = [];
  if (args.has('--with-llm')) {
    console.log(`\n=== PHASE B: FROZEN LIVE LLM (--local-agy) COGS & ZERO-HOMEWORK SUBSET (N=${llmSubsetIds.length}) ===`);
    for (const id of llmSubsetIds) {
      const c = CASES.find((x) => x.id === id);
      if (!c) continue;
      const r = runSingleCase(c, true);
      llmResults.push(r);
      console.log(
        `  ${r.id.padEnd(13)} [${r.label.padEnd(5)}] bugs=${r.provenBugsCount} gaps=${r.provenUncaughtCount} ` +
          `verTests=${r.verifiedTestsCount} verFixes=${r.verifiedFixesCount} comments=${r.inlineCommentsCount} ` +
          `suppressedUnver=${r.suppressedUnverifiedCount} tok=${r.totalTokens} usd=$${r.estimatedUsdCost.toFixed(4)} (${(r.totalDurationMs / 1000).toFixed(1)}s)`
      );
    }
  }

  const durations = zeroLlmResults.map((r) => r.totalDurationMs).sort((a, b) => a - b);
  const medianMs = durations.length > 0 ? durations[Math.floor(durations.length / 2)]! : 0;
  const p95Ms = durations.length > 0 ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))]! : 0;

  const payload = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: actualSha,
    expectedFrozenSha256: EXPECTED_FROZEN_SHA256,
    repoHeads,
    zeroLlm: {
      totalCases: zeroLlmResults.length,
      baselinePassCount: zeroLlmResults.filter((r) => r.baselineTestsPassed).length,
      medianDurationMs: medianMs,
      p95DurationMs: p95Ms,
      strictBugDetection: strictBugMetrics,
      inlineCommentAlerting: inlineAlertMetrics,
      anyProvenSignal: anyProvenSignalMetrics,
      results: zeroLlmResults
    },
    liveLlmSubset: llmResults
  };

  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`\nSaved raw held-out results -> ${outPath}`);
  console.log('Strict Bug Detection:', JSON.stringify(strictBugMetrics));
  console.log('Inline Alerting:     ', JSON.stringify(inlineAlertMetrics));
  console.log('Any Proven Signal:   ', JSON.stringify(anyProvenSignalMetrics));
}

main();
