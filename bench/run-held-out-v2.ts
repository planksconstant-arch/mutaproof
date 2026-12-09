/**
 * Strictly Frozen Held-Out Validation Set v2 (`N = 24`) across 4 BRAND-NEW,
 * NEVER-BEFORE-TOUCHED Popular OSS Repositories:
 *   1. dateutil/dateutil (Python, pytest --noconftest, src/ layout)
 *   2. hukkin/tomli      (Python, pytest, src/ layout — stdlib tomllib upstream)
 *   3. ljharb/qs         (CommonJS JS, tape `node test/utils.js`)
 *   4. unjs/ufo          (TypeScript ESM, Vitest 3)
 *
 * Three Ground-Truth Classes (Stress-Testing BOTH Recall AND Precision):
 *   - 12 BUGGY PRs              (green-CI silent regressions: crashes, security, boundaries, semantic)
 *   -  6 CLEAN_REFACTOR PRs     (behavior-preserving refactors -> ground truth CLEAN)
 *   -  6 CLEAN_TESTED_FEATURE   (real behavioral changes WITH a new test -> tests Base-Revert Gate!)
 *
 * Scientific Discipline:
 *   - Runs the EXACT FROZEN v4.0 bundle `packages/check-diff/dist/conclave-diff.cjs`
 *     (`SHA-256: B85305C5C4E5D3D7624DD00D0DA7D1294A94B1A3C1B4C834DE420DF890C44C17`).
 *   - ZERO post-hoc engine edits during or after running this benchmark.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

interface V2Case {
  id: string;
  repo: 'dateutil' | 'tomli' | 'qs' | 'ufo';
  repoSlug: string;
  ecosystem: 'python-pytest' | 'js-tape' | 'typescript-vitest';
  category: 'BUGGY' | 'CLEAN_REFACTOR' | 'CLEAN_TESTED_FEATURE';
  archetype: string;
  description: string;
  filePath: string;
  search: string;
  replace: string;
  /** Optional test addition for CLEAN_TESTED_FEATURE PRs */
  testFilePath?: string;
  testAppend?: string;
  testCmd: string;
}

interface V2CaseResult {
  id: string;
  repo: string;
  repoSlug: string;
  ecosystem: string;
  category: 'BUGGY' | 'CLEAN_REFACTOR' | 'CLEAN_TESTED_FEATURE';
  archetype: string;
  description: string;
  filePath: string;
  baselineTestsPassed: boolean;
  validFaultsEvaluated: number;
  killedCount: number;
  effectiveKillScore: number;
  provenBugsCount: number;
  provenBugSources: string[];
  provenBugSignatures: string[];
  provenUncaughtCount: number;
  provenGapCategories: string[];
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

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V4_FROZEN_SHA256 = 'B85305C5C4E5D3D7624DD00D0DA7D1294A94B1A3C1B4C834DE420DF890C44C17';
const EVAL_DIR = path.join(os.tmpdir(), 'conclave-held-out-v2');
const VITEST_V3_CLI = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');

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

const CASES: V2Case[] = [
  // =========================================================================
  // REPO 1: dateutil/dateutil (Python, pytest --noconftest, src/ layout)
  // =========================================================================
  {
    id: 'du-bug-1',
    repo: 'dateutil',
    repoSlug: 'dateutil/dateutil',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'boundary_off_by_one',
    description: 'Changes `ord(sep) >= 128` to `ord(sep) > 128` in isoparser.__init__ — accepts non-ASCII char 0x80 and crashes on .encode("ascii")',
    filePath: 'src/dateutil/parser/isoparser.py',
    search: "            if (len(sep) != 1 or ord(sep) >= 128 or sep in '0123456789'):",
    replace: "            if (len(sep) != 1 or ord(sep) > 128 or sep in '0123456789'):",
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_isoparser.py`
  },
  {
    id: 'du-bug-2',
    repo: 'dateutil',
    repoSlug: 'dateutil/dateutil',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'boundary_off_by_one',
    description: 'Changes `if y > 1600:` to `if y >= 1600:` in easter() Orthodox century calculation',
    filePath: 'src/dateutil/easter.py',
    search: '            if y > 1600:',
    replace: '            if y >= 1600:',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_easter.py`
  },
  {
    id: 'du-bug-3',
    repo: 'dateutil',
    repoSlug: 'dateutil/dateutil',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'crash_unguarded_index',
    description: 'Adds unguarded `if dt_str[0] == 43:` in isoparser.isoparse() — crashes with IndexError on empty string "" (base raised ValueError)',
    filePath: 'src/dateutil/parser/isoparser.py',
    search: '        components, pos = self._parse_isodate(dt_str)',
    replace: '        if dt_str[0] == 43:\n            dt_str = dt_str[1:]\n        components, pos = self._parse_isodate(dt_str)',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_isoparser.py`
  },
  {
    id: 'du-clean-1',
    repo: 'dateutil',
    repoSlug: 'dateutil/dateutil',
    ecosystem: 'python-pytest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in easter()',
    filePath: 'src/dateutil/easter.py',
    search: '    p = i - j + e\n    d = 1 + (p + 27 + (p + 6)//40) % 31',
    replace: '    p = i - j + e\n    day_offset = p + 27 + (p + 6)//40\n    d = 1 + day_offset % 31',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_easter.py`
  },
  {
    id: 'du-feat-1',
    repo: 'dateutil',
    repoSlug: 'dateutil/dateutil',
    ecosystem: 'python-pytest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested change: easter() raises ValueError for year == 0 with accompanying pytest test',
    filePath: 'src/dateutil/easter.py',
    search: '    if not (1 <= method <= 3):\n        raise ValueError("invalid method")',
    replace: '    if not (1 <= method <= 3):\n        raise ValueError("invalid method")\n    if year == 0:\n        raise ValueError("year 0 is unsupported")',
    testFilePath: 'tests/test_easter.py',
    testAppend: '\n\ndef test_easter_rejects_year_zero():\n    import pytest\n    from dateutil.easter import easter\n    with pytest.raises(ValueError, match="year 0"):\n        easter(0)\n',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_easter.py`
  },
  {
    id: 'du-feat-2',
    repo: 'dateutil',
    repoSlug: 'dateutil/dateutil',
    ecosystem: 'python-pytest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested change: isoparser(sep) rejects tab "\\t" separator explicitly with test',
    filePath: 'src/dateutil/parser/isoparser.py',
    search: "            if (len(sep) != 1 or ord(sep) >= 128 or sep in '0123456789'):",
    replace: "            if (len(sep) != 1 or ord(sep) >= 128 or sep in '0123456789' or sep == '\\t'):",
    testFilePath: 'tests/test_isoparser.py',
    testAppend: '\n\ndef test_isoparser_rejects_tab_sep():\n    import pytest\n    from dateutil.parser import isoparser\n    with pytest.raises(ValueError):\n        isoparser(sep="\\t")\n',
    testCmd: `"${PY_BIN}" -m pytest -q --noconftest tests/test_isoparser.py`
  },

  // =========================================================================
  // REPO 2: hukkin/tomli (Python, pytest, src/ layout)
  // =========================================================================
  {
    id: 'tomli-bug-1',
    repo: 'tomli',
    repoSlug: 'hukkin/tomli',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'crash_unguarded_index',
    description: 'Adds unguarded BOM fast-path `if __s[0] == "\\ufeff":` in loads() — crashes with IndexError on empty string "" (base returned {})',
    filePath: 'src/tomli/_parser.py',
    search: '    try:\n        src = __s.replace("\\r\\n", "\\n")',
    replace: '    try:\n        if __s[0] == "\\ufeff":\n            __s = __s[1:]\n        src = __s.replace("\\r\\n", "\\n")',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_error.py`
  },
  {
    id: 'tomli-bug-2',
    repo: 'tomli',
    repoSlug: 'hukkin/tomli',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'semantic_sign_inversion',
    description: 'Changes `sign = 1 if sign_str == "+" else -1` to `sign = 1 if sign_str != "-" else -1` in cached_tz() — treats non-sign strings as positive offset',
    filePath: 'src/tomli/_re.py',
    search: '    sign = 1 if sign_str == "+" else -1',
    replace: '    sign = 1 if sign_str != "-" else -1',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_misc.py tests/test_error.py`
  },
  {
    id: 'tomli-bug-3',
    repo: 'tomli',
    repoSlug: 'hukkin/tomli',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'hard_semantic_crlf_drop',
    description: 'Replaces `src = __s.replace("\\r\\n", "\\n")` with `src = __s` in loads() — fails on CRLF TOML documents',
    filePath: 'src/tomli/_parser.py',
    search: '        src = __s.replace("\\r\\n", "\\n")',
    replace: '        if not isinstance(__s, str):\n            raise TypeError("Expected str")\n        src = __s',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_error.py`
  },
  {
    id: 'tomli-clean-1',
    repo: 'tomli',
    repoSlug: 'hukkin/tomli',
    ecosystem: 'python-pytest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in cached_tz()',
    filePath: 'src/tomli/_re.py',
    search: '    sign = 1 if sign_str == "+" else -1\n    return timezone(',
    replace: '    sign = 1 if sign_str == "+" else -1\n    offset_hours = sign * int(hour_str)\n    return timezone(',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_misc.py tests/test_error.py`
  },
  {
    id: 'tomli-clean-2',
    repo: 'tomli',
    repoSlug: 'hukkin/tomli',
    ecosystem: 'python-pytest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in loads() return',
    filePath: 'src/tomli/_parser.py',
    search: '    return out.data.dict',
    replace: '    result = out.data.dict\n    return result',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_misc.py tests/test_error.py`
  },
  {
    id: 'tomli-feat-1',
    repo: 'tomli',
    repoSlug: 'hukkin/tomli',
    ecosystem: 'python-pytest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested change: loads() strips UTF-8 BOM prefix safely with accompanying pytest test',
    filePath: 'src/tomli/_parser.py',
    search: '        src = __s.replace("\\r\\n", "\\n")',
    replace: '        cleaned = __s[1:] if __s.startswith("\\ufeff") else __s\n        src = cleaned.replace("\\r\\n", "\\n")',
    testFilePath: 'tests/test_misc.py',
    testAppend: '\n\ndef test_loads_strips_utf8_bom():\n    import tomli\n    assert tomli.loads("\\ufeffa = 1") == {"a": 1}\n',
    testCmd: `"${PY_BIN}" -m pytest -q tests/test_misc.py tests/test_error.py`
  },

  // =========================================================================
  // REPO 3: ljharb/qs (CommonJS JS, tape `node test/utils.js`)
  // =========================================================================
  {
    id: 'qs-bug-1',
    repo: 'qs',
    repoSlug: 'ljharb/qs',
    ecosystem: 'js-tape',
    category: 'BUGGY',
    archetype: 'boundary_off_by_one',
    description: 'Changes `index >= 0` to `index > 0` in isIndexKey() — rejects valid index "0"',
    filePath: 'lib/utils.js',
    search: '    return String(index) === key && index >= 0;',
    replace: '    return String(index) === key && index > 0;',
    testCmd: `"${process.execPath}" test/utils.js`
  },
  {
    id: 'qs-bug-2',
    repo: 'qs',
    repoSlug: 'ljharb/qs',
    ecosystem: 'js-tape',
    category: 'BUGGY',
    archetype: 'security_proto_guard_drop',
    description: 'Changes `key === \'__proto__\' && defineProperty` to `key === \'__proto__\' && false` — disables safe __proto__ defineProperty guard',
    filePath: 'lib/utils.js',
    search: "    if (key === '__proto__' && defineProperty) {",
    replace: "    if (key === '__proto__' && !defineProperty) {",
    testCmd: `"${process.execPath}" test/utils.js`
  },
  {
    id: 'qs-bug-3',
    repo: 'qs',
    repoSlug: 'ljharb/qs',
    ecosystem: 'js-tape',
    category: 'BUGGY',
    archetype: 'hard_semantic_numeric_index',
    description: 'Changes `num > max` to `num >= max` in maxNumericIndex()',
    filePath: 'lib/utils.js',
    search: '        if (String(num) === keys[i] && num > max) {',
    replace: '        if (String(num) === keys[i] && num >= max) {',
    testCmd: `"${process.execPath}" test/utils.js`
  },
  {
    id: 'qs-clean-1',
    repo: 'qs',
    repoSlug: 'ljharb/qs',
    ecosystem: 'js-tape',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in isRegExp()',
    filePath: 'lib/utils.js',
    search: "    return Object.prototype.toString.call(obj) === '[object RegExp]';",
    replace: "    var tag = Object.prototype.toString.call(obj);\n    return tag === '[object RegExp]';",
    testCmd: `"${process.execPath}" test/utils.js`
  },
  {
    id: 'qs-clean-2',
    repo: 'qs',
    repoSlug: 'ljharb/qs',
    ecosystem: 'js-tape',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in isPrimitive()',
    filePath: 'lib/utils.js',
    search: "    return value === null || (typeof value !== 'object' && typeof value !== 'function');",
    replace: "    var valueType = typeof value;\n    return value === null || (valueType !== 'object' && valueType !== 'function');",
    testCmd: `"${process.execPath}" test/utils.js`
  },
  {
    id: 'qs-feat-1',
    repo: 'qs',
    repoSlug: 'ljharb/qs',
    ecosystem: 'js-tape',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested change: isRegExp() also rejects plain objects with custom toStringTag + tape test',
    filePath: 'lib/utils.js',
    search: "    return Object.prototype.toString.call(obj) === '[object RegExp]';",
    replace: "    return obj instanceof RegExp && Object.prototype.toString.call(obj) === '[object RegExp]';",
    testFilePath: 'test/utils.js',
    testAppend: "\ntest('isRegExp() rejects fake Symbol.toStringTag', function (t) {\n    var fake = {};\n    fake[Symbol.toStringTag] = 'RegExp';\n    t.equal(utils.isRegExp(fake), false);\n    t.end();\n});\n",
    testCmd: `"${process.execPath}" test/utils.js`
  },

  // =========================================================================
  // REPO 4: unjs/ufo (TypeScript ESM, Vitest 3)
  // =========================================================================
  {
    id: 'ufo-bug-1',
    repo: 'ufo',
    repoSlug: 'unjs/ufo',
    ecosystem: 'typescript-vitest',
    category: 'BUGGY',
    archetype: 'crash_unguarded_index',
    description: 'Adds unguarded `inputString[0].toLowerCase() === "."` fast path in isRelative() — crashes with TypeError on "" (base returned false)',
    filePath: 'src/utils.ts',
    search: 'export function isRelative(inputString: string) {\n  return ["./", "../"].some((string_) => inputString.startsWith(string_));',
    replace: 'export function isRelative(inputString: string) {\n  if (inputString[0].toLowerCase() !== ".") return false;\n  return ["./", "../"].some((string_) => inputString.startsWith(string_));',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run test/utilities.test.ts`
  },
  {
    id: 'ufo-bug-2',
    repo: 'ufo',
    repoSlug: 'unjs/ufo',
    ecosystem: 'typescript-vitest',
    category: 'BUGGY',
    archetype: 'security_encoding_drop',
    description: 'Drops `.replace(ENC_BACKTICK_RE, "`")` in encodeQueryValue() — silently alters backtick query encoding',
    filePath: 'src/encoding.ts',
    search: '      .replace(ENC_BACKTICK_RE, "`")\n      .replace(ENC_CARET_RE, "^")',
    replace: '      .replace(ENC_CARET_RE, "^")',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run test/encoding.test.ts`
  },
  {
    id: 'ufo-bug-3',
    repo: 'ufo',
    repoSlug: 'unjs/ufo',
    ecosystem: 'typescript-vitest',
    category: 'BUGGY',
    archetype: 'security_regex_anchor_bypass',
    description: 'Drops `$` end anchor on `PROTOCOL_SCRIPT_RE` — `isScriptProtocol("javascript:foo")` returns true instead of strict protocol-only match',
    filePath: 'src/utils.ts',
    search: 'const PROTOCOL_SCRIPT_RE = /^[\\s\\0]*(blob|data|javascript|vbscript):$/i;',
    replace: 'const PROTOCOL_SCRIPT_RE = /^[\\s\\0]*(blob|data|javascript|vbscript):/i;',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run test/utilities.test.ts`
  },
  {
    id: 'ufo-clean-1',
    repo: 'ufo',
    repoSlug: 'unjs/ufo',
    ecosystem: 'typescript-vitest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in decodePath()',
    filePath: 'src/encoding.ts',
    search: '  return decode(text.replace(ENC_SLASH_RE, "%252F"));',
    replace: '  const normalized = text.replace(ENC_SLASH_RE, "%252F");\n  return decode(normalized);',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run test/encoding.test.ts`
  },
  {
    id: 'ufo-feat-1',
    repo: 'ufo',
    repoSlug: 'unjs/ufo',
    ecosystem: 'typescript-vitest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested change: decodeQueryKey() trims NUL bytes + accompanying Vitest test',
    filePath: 'src/encoding.ts',
    search: 'export function decodeQueryKey(text: string): string {\n  return decode(text.replace(PLUS_RE, " "));\n}',
    replace: 'export function decodeQueryKey(text: string): string {\n  return decode(text.replace(PLUS_RE, " ").replace(/\\0/g, ""));\n}',
    testFilePath: 'test/encoding.test.ts',
    testAppend: '\nimport { decodeQueryKey as _dk } from "../src";\ndescribe("decodeQueryKey nul strip", () => {\n  test("strips nul", () => {\n    expect(_dk("a\\0b")).toBe("ab");\n  });\n});\n',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run test/encoding.test.ts`
  },
  {
    id: 'ufo-feat-2',
    repo: 'ufo',
    repoSlug: 'unjs/ufo',
    ecosystem: 'typescript-vitest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested change: isRelative() also treats bare "." as relative + accompanying Vitest test',
    filePath: 'src/utils.ts',
    search: 'export function isRelative(inputString: string) {\n  return ["./", "../"].some((string_) => inputString.startsWith(string_));\n}',
    replace: 'export function isRelative(inputString: string) {\n  if (inputString === ".") return true;\n  return ["./", "../"].some((string_) => inputString.startsWith(string_));\n}',
    testFilePath: 'test/utilities.test.ts',
    testAppend: '\nimport { isRelative as _isRel } from "../src";\ndescribe("isRelative bare dot", () => {\n  test("accepts dot", () => {\n    expect(_isRel(".")).toBe(true);\n  });\n});\n',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run test/utilities.test.ts`
  }
];

function computeBundleSha256(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function resetRepo(repoDir: string): void {
  execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe', windowsHide: true });
}

function applyCaseDiff(repoDir: string, c: V2Case): void {
  const abs = path.join(repoDir, c.filePath);
  const raw = fs.readFileSync(abs, 'utf8');
  const usesCrlf = raw.includes('\r\n');
  const search = usesCrlf ? c.search.replace(/\r?\n/g, '\r\n') : c.search;
  const replace = usesCrlf ? c.replace.replace(/\r?\n/g, '\r\n') : c.replace;
  if (!raw.includes(search)) {
    throw new Error(`[${c.id}] search snippet not found in ${c.filePath}`);
  }
  const updated = raw.replace(search, replace);
  if (updated === raw) throw new Error(`[${c.id}] diff produced no change`);
  fs.writeFileSync(abs, updated, 'utf8');

  if (c.testFilePath && c.testAppend) {
    const testAbs = path.join(repoDir, c.testFilePath);
    const existingTest = fs.readFileSync(testAbs, 'utf8');
    fs.writeFileSync(testAbs, existingTest + c.testAppend, 'utf8');
  }
}

function parseJsonFromStdout(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(`No JSON object in stdout: ${trimmed.slice(0, 300)}`);
  return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
}

function computeConfusion(results: V2CaseResult[], pred: (r: V2CaseResult) => boolean) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let fpRefactor = 0;
  let fpFeature = 0;
  for (const r of results) {
    if (!r.baselineTestsPassed) continue;
    const p = pred(r);
    if (r.category === 'BUGGY') {
      if (p) tp++;
      else fn++;
    } else {
      if (p) {
        fp++;
        if (r.category === 'CLEAN_REFACTOR') fpRefactor++;
        else fpFeature++;
      } else {
        tn++;
      }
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
    fpRefactor,
    fpFeature,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    fpRate: Number(fpRate.toFixed(4))
  };
}

function runSingleCase(c: V2Case, useLocalAgy: boolean): V2CaseResult {
  const repoDir = path.join(EVAL_DIR, c.repo);
  resetRepo(repoDir);
  const t0 = performance.now();
  try {
    applyCaseDiff(repoDir, c);
    const args = [BUNDLE_PATH, '--diff', 'HEAD', '--test', c.testCmd, '--max-comments', '3'];
    if (useLocalAgy) args.push('--local-agy');
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (c.repo === 'dateutil' || c.repo === 'tomli') {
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
        category: c.category,
        archetype: c.archetype,
        description: c.description,
        filePath: c.filePath,
        baselineTestsPassed: false,
        validFaultsEvaluated: 0,
        killedCount: 0,
        effectiveKillScore: 0,
        provenBugsCount: 0,
        provenBugSources: [],
        provenBugSignatures: [],
        provenUncaughtCount: 0,
        provenGapCategories: [],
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
      provenProductionBugs?: Array<{ source?: string; errorSignature?: string }>;
      provenUncaughtFaults?: Array<{ category?: string }>;
      verifiedRegressionTestsCount?: number;
      verifiedFixesCount?: number;
      githubReview?: { comments?: unknown[]; suppressedUnverifiedCount?: number };
      usageMetrics?: { llmCallsCount?: number; totalTokens?: number; estimatedUsdCost?: number };
      totalDurationMs?: number;
    };
    const bugs = report.provenProductionBugs ?? [];
    const gaps = report.provenUncaughtFaults ?? [];
    return {
      id: c.id,
      repo: c.repo,
      repoSlug: c.repoSlug,
      ecosystem: c.ecosystem,
      category: c.category,
      archetype: c.archetype,
      description: c.description,
      filePath: c.filePath,
      baselineTestsPassed: Boolean(report.baselineTestsPassed),
      validFaultsEvaluated: Number(report.validFaultsEvaluated ?? 0),
      killedCount: Number(report.killedCount ?? 0),
      effectiveKillScore: Number(report.effectiveKillScore ?? 0),
      provenBugsCount: bugs.length,
      provenBugSources: bugs.map((b) => String(b.source ?? '')),
      provenBugSignatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 120)),
      provenUncaughtCount: gaps.length,
      provenGapCategories: gaps.map((g) => String(g.category ?? '')),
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

function validateUpstreamOnly(): void {
  console.log('Validating all 24 Held-Out v2 diffs pass upstream unit tests (NO Conclave invocation)...');
  let failures = 0;
  for (const c of CASES) {
    const repoDir = path.join(EVAL_DIR, c.repo);
    resetRepo(repoDir);
    try {
      applyCaseDiff(repoDir, c);
      const env: NodeJS.ProcessEnv = { ...process.env };
      if (c.repo === 'dateutil' || c.repo === 'tomli') {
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
      console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${c.id.padEnd(14)} (${c.category.padEnd(20)}) -> exit=${res.status}`);
    } catch (err) {
      failures++;
      console.log(`  [ERR ] ${c.id.padEnd(14)} -> ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      resetRepo(repoDir);
    }
  }
  console.log(`\nUpstream v2 validation summary: ${CASES.length - failures}/${CASES.length} passed.`);
  if (failures > 0) process.exit(1);
}

function main(): void {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const ablationIdx = argv.indexOf('--ablation-out');
  const ablationOutArg = ablationIdx >= 0 ? argv[ablationIdx + 1] : undefined;
  const actualSha = computeBundleSha256();
  console.log(`Bundle SHA-256: ${actualSha}`);
  if (!ablationOutArg && actualSha !== EXPECTED_V4_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V4_FROZEN_SHA256}, got ${actualSha}`);
  }
  if (ablationOutArg) {
    console.log(`Running in EXPLICIT ABLATION mode (writing to ${ablationOutArg}; original v2 held-out file untouched).`);
  }

  if (args.has('--validate-only')) {
    validateUpstreamOnly();
    return;
  }

  const outPath = ablationOutArg
    ? path.resolve(ROOT, ablationOutArg)
    : path.join(ROOT, 'bench', 'held-out-v2-results.json');
  const llmSubsetIds = ['tomli-bug-1', 'ufo-bug-2', 'qs-bug-1', 'du-feat-1'];

  if (args.has('--llm-only')) {
    const existing = JSON.parse(fs.readFileSync(outPath, 'utf8')) as Record<string, unknown>;
    const llmResults: V2CaseResult[] = [];
    console.log(`\n=== HELD-OUT V2 PHASE B: FROZEN V4 LIVE LLM (--local-agy, N=${llmSubsetIds.length}) ===`);
    for (const id of llmSubsetIds) {
      const c = CASES.find((x) => x.id === id);
      if (!c) continue;
      const r = runSingleCase(c, true);
      llmResults.push(r);
      console.log(
        `  ${r.id.padEnd(13)} [${r.category.padEnd(20)}] bugs=${r.provenBugsCount} gaps=${r.provenUncaughtCount} ` +
          `verTests=${r.verifiedTestsCount} verFixes=${r.verifiedFixesCount} comments=${r.inlineCommentsCount} ` +
          `suppressedUnver=${r.suppressedUnverifiedCount} calls=${r.llmCallsCount} tok=${r.totalTokens} usd=$${r.estimatedUsdCost.toFixed(4)} (${(r.totalDurationMs / 1000).toFixed(1)}s)`
      );
    }
    existing.liveLlmSubset = llmResults;
    existing.liveLlmUpdatedAt = new Date().toISOString();
    fs.writeFileSync(outPath, JSON.stringify(existing, null, 2) + '\n', 'utf8');
    console.log(`\nMerged Held-Out v2 Phase B LLM results -> ${outPath}`);
    return;
  }

  const repoHeads: Record<string, string> = {};
  for (const r of ['dateutil', 'tomli', 'qs', 'ufo'] as const) {
    repoHeads[r] = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: path.join(EVAL_DIR, r),
      encoding: 'utf8',
      windowsHide: true
    }).trim();
  }

  const zeroLlmResults: V2CaseResult[] = [];
  console.log('\n=== HELD-OUT V2 PHASE A: STRICTLY FROZEN V4.0 ZERO-LLM (N=24: 12 BUGGY + 6 REFACTOR + 6 TESTED FEATURE) ===');
  for (const c of CASES) {
    const r = runSingleCase(c, false);
    zeroLlmResults.push(r);
    console.log(
      `  ${r.id.padEnd(13)} [${r.category.padEnd(20)}] base=${r.baselineTestsPassed ? 'PASS' : 'FAIL'} ` +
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
  const durations = zeroLlmResults.map((r) => r.totalDurationMs).sort((a, b) => a - b);
  const medianMs = durations.length > 0 ? durations[Math.floor(durations.length / 2)]! : 0;
  const p95Ms = durations.length > 0 ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))]! : 0;

  const payload = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: actualSha,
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
    liveLlmSubset: []
  };

  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`\nSaved Held-Out v2 results -> ${outPath}`);
  console.log('Strict Bug Detection:', JSON.stringify(strictBugMetrics));
  console.log('Inline Alerting:     ', JSON.stringify(inlineAlertMetrics));
  console.log('Any Proven Signal:   ', JSON.stringify(anyProvenSignalMetrics));
}

main();
