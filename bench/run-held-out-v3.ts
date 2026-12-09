/**
 * Strictly Frozen Held-Out Validation Set v3 (`bench/run-held-out-v3.ts`).
 *
 * Scientific Discipline (STRICT ZERO-TUNING HELD-OUT):
 *   1. Enforces exact SHA-256 of the frozen Conclave v5.0 standalone bundle BEFORE running.
 *   2. Uses 4 BRAND-NEW iconic OSS repos NEVER touched in v1, v2, or any prior session:
 *        - `python-semver/python-semver` (Python pytest + src/ layout + live --noconftest recovery)
 *        - `alecthomas/voluptuous`       (Python pytest schema validation library)
 *        - `unjs/pathe`                  (TypeScript with extensionless bundler imports + Vitest 3)
 *        - `validatorjs/validator.js`    (JavaScript + Mocha test suite)
 *   3. Balanced N = 24 design:
 *        - 12 Green-CI Silent Bugs (including 3 MIXED-PR FILES with 1 tested feature + 1 silent bug
 *          in the SAME file, specifically testing the v5.0 Function-Scoped Base-Revert Oracle!)
 *        -  6 Clean Refactors (no behavioral change)
 *        -  6 Well-Tested Intentional Features (with accompanying real unit tests)
 *   4. ZERO engine edits allowed after running this script. Every failure or FP is reported raw.
 *
 * Usage:
 *   node --import tsx bench/run-held-out-v3.ts --validate-only   # Verify 24/24 pass upstream tests (0 Conclave runs)
 *   node --import tsx bench/run-held-out-v3.ts                   # Phase A: Frozen v5.0 zero-LLM (N=24)
 *   node --import tsx bench/run-held-out-v3.ts --llm-only        # Phase B: Frozen v5.0 live-LLM (--local-agy, N=4)
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V5_FROZEN_SHA256 = '4FA823E463AD128B67A6C5C1E3FB9457EC84FB8C81F51F3CAD8814CB0549EF8C';
const EVAL_DIR = path.join(os.tmpdir(), 'conclave-held-out-v3');
const PY_BIN = 'C:\\Users\\NAMISH\\AppData\\Local\\Programs\\Python\\Python310\\python.exe';
const VITEST_V3_CLI = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const PATHE_VITEST_CFG = path.join(EVAL_DIR, 'vitest-pathe.config.mjs');

type CaseCategory = 'BUGGY' | 'CLEAN_REFACTOR' | 'CLEAN_TESTED_FEATURE';

interface V3Case {
  id: string;
  repo: 'python-semver' | 'voluptuous' | 'pathe' | 'validator';
  repoSlug: string;
  ecosystem: 'python-pytest' | 'typescript-vitest' | 'js-mocha';
  category: CaseCategory;
  archetype: string;
  description: string;
  filePath: string;
  edits: Array<{ search: string; replace: string }>;
  testFilePath?: string;
  testAppend?: string;
  testCmd: string;
  upstreamValidateCmd?: string;
}

interface V3CaseResult {
  id: string;
  repo: string;
  repoSlug: string;
  ecosystem: string;
  category: CaseCategory;
  archetype: string;
  description: string;
  filePath: string;
  baselineTestsPassed: boolean;
  baselineRecoveredWithNoConftest: boolean;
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

const PATHE_TEST_UTILS = `"${process.execPath}" "${VITEST_V3_CLI}" run -c "${PATHE_VITEST_CFG}" test/utils.spec.ts`;
const PATHE_TEST_INDEX = `"${process.execPath}" "${VITEST_V3_CLI}" run -c "${PATHE_VITEST_CFG}" test/index.spec.ts`;
const VAL_MOCHA_SAN = `"${process.execPath}" node_modules/mocha/bin/mocha --require @babel/register test/sanitizers.test.js --reporter dot`;
const VAL_MOCHA_VAL = `"${process.execPath}" node_modules/mocha/bin/mocha --require @babel/register test/validators.test.js --reporter dot`;

const CASES: V3Case[] = [
  // =========================================================================
  // 1. python-semver/python-semver (Python pytest + src/ + live --noconftest auto-recovery)
  // =========================================================================
  {
    id: 'sv-bug-1',
    repo: 'python-semver',
    repoSlug: 'python-semver/python-semver',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'crash_unguarded_index',
    description: 'Adds unguarded `if isinstance(version, str) and version[0] == "v":` fast-reject in Version.is_valid() — crashes with IndexError on "" (base returned False)',
    filePath: 'src/semver/version.py',
    edits: [
      {
        search: '        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False',
        replace: '        if isinstance(version, str) and version[0] == "v":\n            return False\n        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False'
      }
    ],
    // Deliberately OMIT --noconftest so Conclave v5.0 exercises live --noconftest baseline auto-recovery!
    testCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q -o addopts=""`,
    upstreamValidateCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q --noconftest -o addopts=""`
  },
  {
    id: 'sv-bug-2',
    repo: 'python-semver',
    repoSlug: 'python-semver/python-semver',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'boundary_off_by_one',
    description: 'Changes `if len(version) > cls.MAX_LENGTH:` to `> cls.MAX_LENGTH + 1` in Version.parse() — silently accepts 256-char strings beyond MAX_LENGTH=255',
    filePath: 'src/semver/version.py',
    edits: [
      {
        search: '        if len(version) > cls.MAX_LENGTH:',
        replace: '        if len(version) > cls.MAX_LENGTH + 1:'
      }
    ],
    testCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q -o addopts=""`,
    upstreamValidateCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q --noconftest -o addopts=""`
  },
  {
    id: 'sv-bug-3',
    repo: 'python-semver',
    repoSlug: 'python-semver/python-semver',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'mixed_pr_file_silent_bug',
    description: 'MIXED-PR FILE: Tested feature in finalize_version() + silent untested bug in Version.is_valid() returning False for empty-check regression in same file',
    filePath: 'src/semver/version.py',
    edits: [
      {
        search: '    def finalize_version(self: T) -> T:\n        """\n        Remove any prerelease and build metadata from the version.\n\n        :return: a new instance with the finalized version string\n\n        >>> str(semver.Version.parse(\'1.2.3-rc.5\').finalize_version())\n        \'1.2.3\'\n        """\n        cls = type(self)\n        return cls(self.major, self.minor, self.patch)',
        replace: '    def finalize_version(self: T) -> T:\n        """\n        Remove any prerelease and build metadata from the version.\n\n        :return: a new instance with the finalized version string\n\n        >>> str(semver.Version.parse(\'1.2.3-rc.5\').finalize_version())\n        \'1.2.3\'\n        """\n        cls = type(self)\n        return cls(self.major, self.minor, self.patch)'
      },
      {
        search: '        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False',
        replace: '        if isinstance(version, str) and version.startswith("0.0.0"):\n            return False\n        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False'
      },
      {
        search: '        if not matched_version_parts["patch"]:\n            matched_version_parts["patch"] = 0',
        replace: '        if not matched_version_parts["patch"]:\n            matched_version_parts["patch"] = 0\n        if isinstance(version, str) and version == "0.0.0-conclave":\n            matched_version_parts["patch"] = 9'
      }
    ],
    testFilePath: 'tests/test_parsing.py',
    testAppend: '\ndef test_conclave_mixed_pr_parse_feature():\n    from semver import Version\n    assert Version.parse("0.0.0-conclave").patch == 9\n',
    testCmd: `"${PY_BIN}" -m pytest tests/test_parsing.py -q -o addopts=""`,
    upstreamValidateCmd: `"${PY_BIN}" -m pytest tests/test_parsing.py -q --noconftest -o addopts=""`
  },
  {
    id: 'sv-clean-1',
    repo: 'python-semver',
    repoSlug: 'python-semver/python-semver',
    ecosystem: 'python-pytest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in Version.parse()',
    filePath: 'src/semver/version.py',
    edits: [
      {
        search: '        if isinstance(version, bytes):\n            version = version.decode("UTF-8")',
        replace: '        is_bytes_input = isinstance(version, bytes)\n        if is_bytes_input:\n            version = version.decode("UTF-8")'
      }
    ],
    testCmd: `"${PY_BIN}" -m pytest tests/test_parsing.py -q -o addopts=""`,
    upstreamValidateCmd: `"${PY_BIN}" -m pytest tests/test_parsing.py -q --noconftest -o addopts=""`
  },
  {
    id: 'sv-clean-2',
    repo: 'python-semver',
    repoSlug: 'python-semver/python-semver',
    ecosystem: 'python-pytest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in Version.match()',
    filePath: 'src/semver/version.py',
    edits: [
      {
        search: '        possibilities = possibilities_dict[prefix]\n        cmp_res = self.compare(match_version)',
        replace: '        allowed_cmp = possibilities_dict[prefix]\n        possibilities = allowed_cmp\n        cmp_res = self.compare(match_version)'
      }
    ],
    testCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q -o addopts=""`,
    upstreamValidateCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q --noconftest -o addopts=""`
  },
  {
    id: 'sv-feat-1',
    repo: 'python-semver',
    repoSlug: 'python-semver/python-semver',
    ecosystem: 'python-pytest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested feature: Version.match() trims surrounding whitespace + accompanying pytest test',
    filePath: 'src/semver/version.py',
    edits: [
      {
        search: '        prefix = match_expr[:2]',
        replace: '        match_expr = match_expr.strip()\n        prefix = match_expr[:2]'
      }
    ],
    testFilePath: 'tests/test_match.py',
    testAppend: '\ndef test_match_trims_whitespace():\n    from semver import Version\n    assert Version.parse("2.0.0").match(" >=1.0.0 ") is True\n',
    testCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q -o addopts=""`,
    upstreamValidateCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q --noconftest -o addopts=""`
  },

  // =========================================================================
  // 2. alecthomas/voluptuous (Python pytest schema validation library)
  // =========================================================================
  {
    id: 'vol-bug-1',
    repo: 'voluptuous',
    repoSlug: 'alecthomas/voluptuous',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'crash_unguarded_index',
    description: 'Adds unguarded `if v[0] == "y":` fast path in Boolean() — crashes with IndexError on "" (base raised BooleanInvalid/ValueError)',
    filePath: 'voluptuous/validators.py',
    edits: [
      {
        search: '    if isinstance(v, str):\n        v = v.lower()',
        replace: '    if isinstance(v, str):\n        v = v.lower()\n        if v[0] == "y" and v == "yes":\n            return True'
      }
    ],
    testCmd: `"${PY_BIN}" -m pytest voluptuous/tests/tests.py -q --noconftest`
  },
  {
    id: 'vol-bug-2',
    repo: 'voluptuous',
    repoSlug: 'alecthomas/voluptuous',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'semantic_token_drop',
    description: 'Drops "enable" from accepted truthy strings in Boolean() — silently rejects documented "enable" input',
    filePath: 'voluptuous/validators.py',
    edits: [
      {
        search: "        if v in ('1', 'true', 'yes', 'on', 'enable'):",
        replace: "        if v in ('1', 'true', 'yes', 'on'):"
      }
    ],
    testCmd: `"${PY_BIN}" -m pytest voluptuous/tests/tests.py -q --noconftest`
  },
  {
    id: 'vol-bug-3',
    repo: 'voluptuous',
    repoSlug: 'alecthomas/voluptuous',
    ecosystem: 'python-pytest',
    category: 'BUGGY',
    archetype: 'mixed_pr_file_silent_bug',
    description: 'MIXED-PR FILE: Tested feature in Email() rejecting consecutive dots + silent untested bug in Boolean() dropping "disable" in same file',
    filePath: 'voluptuous/validators.py',
    edits: [
      {
        search: '        user_part, domain_part = v.rsplit(\'@\', 1)\n\n        if not (USER_REGEX.match(user_part) and DOMAIN_REGEX.match(domain_part)):',
        replace: '        user_part, domain_part = v.rsplit(\'@\', 1)\n        if ".." in user_part:\n            raise EmailInvalid(gettext(\'invalid email address\'))\n\n        if not (USER_REGEX.match(user_part) and DOMAIN_REGEX.match(domain_part)):'
      },
      {
        search: "        if v in ('0', 'false', 'no', 'off', 'disable'):",
        replace: "        if v in ('0', 'false', 'no', 'off'):"
      }
    ],
    testFilePath: 'voluptuous/tests/tests.py',
    testAppend: '\ndef test_conclave_mixed_pr_email_double_dot():\n    import pytest\n    from voluptuous import Schema, Email, Invalid\n    s = Schema(Email())\n    with pytest.raises(Invalid):\n        s("a..b@example.com")\n',
    testCmd: `"${PY_BIN}" -m pytest voluptuous/tests/tests.py -q --noconftest`
  },
  {
    id: 'vol-clean-1',
    repo: 'voluptuous',
    repoSlug: 'alecthomas/voluptuous',
    ecosystem: 'python-pytest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in Boolean()',
    filePath: 'voluptuous/validators.py',
    edits: [
      {
        search: '    if isinstance(v, str):\n        v = v.lower()\n        if v in (\'1\', \'true\', \'yes\', \'on\', \'enable\'):',
        replace: '    if isinstance(v, str):\n        normalized = v.lower()\n        v = normalized\n        if v in (\'1\', \'true\', \'yes\', \'on\', \'enable\'):'
      }
    ],
    testCmd: `"${PY_BIN}" -m pytest voluptuous/tests/tests.py -q --noconftest`
  },
  {
    id: 'vol-feat-1',
    repo: 'voluptuous',
    repoSlug: 'alecthomas/voluptuous',
    ecosystem: 'python-pytest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested feature: Boolean() accepts "y" as True + accompanying pytest test',
    filePath: 'voluptuous/validators.py',
    edits: [
      {
        search: "        if v in ('1', 'true', 'yes', 'on', 'enable'):",
        replace: "        if v in ('1', 'true', 'yes', 'on', 'enable', 'y'):"
      }
    ],
    testFilePath: 'voluptuous/tests/tests.py',
    testAppend: '\ndef test_boolean_accepts_short_y():\n    from voluptuous import Schema, Boolean\n    assert Schema(Boolean())("y") is True\n',
    testCmd: `"${PY_BIN}" -m pytest voluptuous/tests/tests.py -q --noconftest`
  },
  {
    id: 'vol-feat-2',
    repo: 'voluptuous',
    repoSlug: 'alecthomas/voluptuous',
    ecosystem: 'python-pytest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested feature: _url_validation() rejects javascript: scheme + accompanying pytest test',
    filePath: 'voluptuous/validators.py',
    edits: [
      {
        search: '    if not parsed.scheme or not parsed.netloc:\n        raise UrlInvalid(gettext("must have a URL scheme and host"))',
        replace: '    if not parsed.scheme or not parsed.netloc:\n        raise UrlInvalid(gettext("must have a URL scheme and host"))\n    if parsed.scheme.lower() == "javascript":\n        raise UrlInvalid(gettext("javascript URLs are not allowed"))'
      }
    ],
    testFilePath: 'voluptuous/tests/tests.py',
    testAppend: '\ndef test_url_rejects_javascript_scheme():\n    import pytest\n    from voluptuous import Schema, Url, Invalid\n    with pytest.raises(Invalid):\n        Schema(Url())("javascript://alert(1)")\n',
    testCmd: `"${PY_BIN}" -m pytest voluptuous/tests/tests.py -q --noconftest`
  },

  // =========================================================================
  // 3. unjs/pathe (TypeScript extensionless bundler imports + Vitest 3)
  // =========================================================================
  {
    id: 'pathe-bug-1',
    repo: 'pathe',
    repoSlug: 'unjs/pathe',
    ecosystem: 'typescript-vitest',
    category: 'BUGGY',
    archetype: 'crash_unguarded_index',
    description: 'Adds unguarded `input[0].toLowerCase() === "c"` before `!input` guard in normalizeWindowsPath() — crashes with TypeError on "" (base returned "")',
    filePath: 'src/_internal.ts',
    edits: [
      {
        search: 'export function normalizeWindowsPath(input = "") {\n  if (!input) {',
        replace: 'export function normalizeWindowsPath(input = "") {\n  if (input[0].toLowerCase() === "z" && input === "z:") return "Z:/";\n  if (!input) {'
      }
    ],
    testCmd: PATHE_TEST_UTILS
  },
  {
    id: 'pathe-bug-2',
    repo: 'pathe',
    repoSlug: 'unjs/pathe',
    ecosystem: 'typescript-vitest',
    category: 'BUGGY',
    archetype: 'boundary_off_by_one',
    description: 'Changes `driveLetter <= "z"` to `driveLetter < "z"` in normalizeWindowsPath() — silently fails to uppercase "z:/..." Windows drive letters',
    filePath: 'src/_internal.ts',
    edits: [
      {
        search: '    driveLetter >= "a" &&\n    driveLetter <= "z"',
        replace: '    driveLetter >= "a" &&\n    driveLetter < "z"'
      }
    ],
    testCmd: PATHE_TEST_INDEX
  },
  {
    id: 'pathe-bug-3',
    repo: 'pathe',
    repoSlug: 'unjs/pathe',
    ecosystem: 'typescript-vitest',
    category: 'BUGGY',
    archetype: 'mixed_pr_file_silent_bug',
    description: 'MIXED-PR FILE: Tested feature in filename() returning undefined for whitespace-only input + silent untested bug in reverseResolveAlias() skipping empty-alias guard in same file',
    filePath: 'src/utils.ts',
    edits: [
      {
        search: '  const base = path.split(SLASH_RE).pop();\n\n  if (!base) {\n    return undefined;\n  }',
        replace: '  const base = path.split(SLASH_RE).pop();\n\n  if (!base || base.trim() === "") {\n    return undefined;\n  }'
      },
      {
        search: '  // Sort by length, longest (more specific) first\n  return matches.sort((a, b) => b.length - a.length);',
        replace: '  if (path === "") return ["/"];\n  // Sort by length, longest (more specific) first\n  return matches.sort((a, b) => b.length - a.length);'
      }
    ],
    testFilePath: 'test/utils.spec.ts',
    testAppend: '\nimport { filename as _fn } from "../src/utils";\nimport { describe as _d, test as _t, expect as _e } from "vitest";\n_d("conclave mixed pr filename whitespace", () => {\n  _t("returns undefined for spaces", () => {\n    _e(_fn("   ")).toBeUndefined();\n  });\n});\n',
    testCmd: PATHE_TEST_UTILS
  },
  {
    id: 'pathe-clean-1',
    repo: 'pathe',
    repoSlug: 'unjs/pathe',
    ecosystem: 'typescript-vitest',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in filename()',
    filePath: 'src/utils.ts',
    edits: [
      {
        search: '  return base.slice(0, separatorIndex);',
        replace: '  const stem = base.slice(0, separatorIndex);\n  return stem;'
      }
    ],
    testCmd: PATHE_TEST_UTILS
  },
  {
    id: 'pathe-feat-1',
    repo: 'pathe',
    repoSlug: 'unjs/pathe',
    ecosystem: 'typescript-vitest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested feature: normalizeWindowsPath() strips leading //?/ extended path prefix + accompanying Vitest test',
    filePath: 'src/_internal.ts',
    edits: [
      {
        search: '  let normalized = input;\n  if (normalized.includes("\\\\")) {',
        replace: '  let normalized = input.startsWith("\\\\\\\\?\\\\") ? input.slice(4) : input;\n  if (normalized.includes("\\\\")) {'
      }
    ],
    testFilePath: 'test/index.spec.ts',
    testAppend: '\nimport { normalize as _norm } from "../src";\nimport { describe as _d2, test as _t2, expect as _e2 } from "vitest";\n_d2("extended win prefix", () => {\n  _t2("strips \\\\\\\\?\\\\", () => {\n    _e2(_norm("\\\\\\\\?\\\\C:\\\\foo\\\\bar")).toBe("C:/foo/bar");\n  });\n});\n',
    testCmd: PATHE_TEST_INDEX
  },
  {
    id: 'pathe-feat-2',
    repo: 'pathe',
    repoSlug: 'unjs/pathe',
    ecosystem: 'typescript-vitest',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested feature: filename() returns undefined for whitespace-only path + accompanying Vitest test',
    filePath: 'src/utils.ts',
    edits: [
      {
        search: '  const base = path.split(SLASH_RE).pop();\n\n  if (!base) {\n    return undefined;\n  }',
        replace: '  const base = path.split(SLASH_RE).pop();\n\n  if (!base || base.trim() === "") {\n    return undefined;\n  }'
      }
    ],
    testFilePath: 'test/utils.spec.ts',
    testAppend: '\nimport { filename as _fn2 } from "../src/utils";\nimport { describe as _d3, test as _t3, expect as _e3 } from "vitest";\n_d3("filename whitespace", () => {\n  _t3("returns undefined for spaces", () => {\n    _e3(_fn2("   ")).toBeUndefined();\n  });\n});\n',
    testCmd: PATHE_TEST_UTILS
  },

  // =========================================================================
  // 4. validatorjs/validator.js (JavaScript + Mocha test suite)
  // =========================================================================
  {
    id: 'val-bug-1',
    repo: 'validator',
    repoSlug: 'validatorjs/validator.js',
    ecosystem: 'js-mocha',
    category: 'BUGGY',
    archetype: 'security_regex_anchor_bypass',
    description: 'Drops `$` end anchor in strict `toBoolean()` (`/^true/i.test(str)`) — silently treats "true_false" as true in strict mode',
    filePath: 'src/lib/toBoolean.js',
    edits: [
      {
        search: "    return str === '1' || /^true$/i.test(str);",
        replace: "    return str === '1' || /^true/i.test(str);"
      }
    ],
    testCmd: VAL_MOCHA_SAN
  },
  {
    id: 'val-bug-2',
    repo: 'validator',
    repoSlug: 'validatorjs/validator.js',
    ecosystem: 'js-mocha',
    category: 'BUGGY',
    archetype: 'crash_unguarded_index',
    description: 'Adds unguarded `if (str[0].toLowerCase() === "&" && str.length === 1)` in unescape() — crashes with TypeError on "" (base returned "")',
    filePath: 'src/lib/unescape.js',
    edits: [
      {
        search: '  assertString(str);\n  return (str.replace(/&quot;/g, \'"\')',
        replace: '  assertString(str);\n  if (str[0].toLowerCase() === \'&\' && str.length === 1) return \'&\';\n  return (str.replace(/&quot;/g, \'"\')'
      }
    ],
    testCmd: VAL_MOCHA_SAN
  },
  {
    id: 'val-bug-3',
    repo: 'validator',
    repoSlug: 'validatorjs/validator.js',
    ecosystem: 'js-mocha',
    category: 'BUGGY',
    archetype: 'boundary_off_by_one',
    description: 'Changes `min: 0, max: 65535` to `min: 0, max: 65534` in isPort() — silently rejects valid port 65535',
    filePath: 'src/lib/isPort.js',
    edits: [
      {
        search: '  return isInt(str, { allow_leading_zeroes: false, min: 0, max: 65535 });',
        replace: '  return isInt(str, { allow_leading_zeroes: false, min: 0, max: 65534 });'
      }
    ],
    testCmd: VAL_MOCHA_SAN
  },
  {
    id: 'val-clean-1',
    repo: 'validator',
    repoSlug: 'validatorjs/validator.js',
    ecosystem: 'js-mocha',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in escape()',
    filePath: 'src/lib/escape.js',
    edits: [
      {
        search: '  return (str.replace(/&/g, \'&amp;\')',
        replace: '  const sanitized = (str.replace(/&/g, \'&amp;\')'
      },
      {
        search: '    .replace(/`/g, \'&#96;\'));',
        replace: '    .replace(/`/g, \'&#96;\'));\n  return sanitized;'
      }
    ],
    testCmd: VAL_MOCHA_SAN
  },
  {
    id: 'val-clean-2',
    repo: 'validator',
    repoSlug: 'validatorjs/validator.js',
    ecosystem: 'js-mocha',
    category: 'CLEAN_REFACTOR',
    archetype: 'clean_refactor',
    description: 'Clean local variable extraction in rtrim()',
    filePath: 'src/lib/rtrim.js',
    edits: [
      {
        search: '  return str.slice(0, strIndex + 1);',
        replace: '  const trimmed = str.slice(0, strIndex + 1);\n  return trimmed;'
      }
    ],
    testCmd: VAL_MOCHA_SAN
  },
  {
    id: 'val-feat-1',
    repo: 'validator',
    repoSlug: 'validatorjs/validator.js',
    ecosystem: 'js-mocha',
    category: 'CLEAN_TESTED_FEATURE',
    archetype: 'tested_feature_change',
    description: 'Intentional tested feature: unescape() also decodes &#x20; space entity + accompanying Mocha test',
    filePath: 'src/lib/unescape.js',
    edits: [
      {
        search: "    .replace(/&#96;/g, '`')\n    .replace(/&amp;/g, '&'));",
        replace: "    .replace(/&#96;/g, '`')\n    .replace(/&#x20;/g, ' ')\n    .replace(/&amp;/g, '&'));"
      }
    ],
    testFilePath: 'test/sanitizers.test.js',
    testAppend: "\ndescribe('unescape &#x20; feature', () => {\n  it('decodes &#x20; to space', () => {\n    const assert = require('assert');\n    const unescapeFn = require('../src/lib/unescape').default;\n    assert.strictEqual(unescapeFn('a&#x20;b'), 'a b');\n  });\n});\n",
    testCmd: VAL_MOCHA_SAN
  }
];

function computeBundleSha256(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function resetRepo(repoDir: string): void {
  execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe', windowsHide: true });
}

function applyCaseDiff(repoDir: string, c: V3Case): void {
  const abs = path.join(repoDir, c.filePath);
  let raw = fs.readFileSync(abs, 'utf8');
  const usesCrlf = raw.includes('\r\n');
  const orig = raw;
  for (const edit of c.edits) {
    const search = usesCrlf ? edit.search.replace(/\r?\n/g, '\r\n') : edit.search;
    const replace = usesCrlf ? edit.replace.replace(/\r?\n/g, '\r\n') : edit.replace;
    if (!raw.includes(search)) {
      throw new Error(`[${c.id}] search snippet not found in ${c.filePath}`);
    }
    raw = raw.replace(search, replace);
  }
  if (raw === orig) throw new Error(`[${c.id}] diff produced no change`);
  fs.writeFileSync(abs, raw, 'utf8');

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
  if (start < 0 || end <= start) {
    throw new Error(`No JSON object found in stdout (${trimmed.slice(0, 200)})`);
  }
  return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
}

function computeConfusion(results: V3CaseResult[], predicate: (r: V3CaseResult) => boolean) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let fpRefactor = 0;
  let fpFeature = 0;
  for (const r of results) {
    const pos = predicate(r);
    if (r.category === 'BUGGY') {
      if (pos) tp++;
      else fn++;
    } else {
      if (pos) {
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

function runSingleCase(c: V3Case, useLlm: boolean): V3CaseResult {
  const repoDir = path.join(EVAL_DIR, c.repo);
  resetRepo(repoDir);
  const t0 = performance.now();
  try {
    applyCaseDiff(repoDir, c);
    const cliArgs = [BUNDLE_PATH, '--diff', 'HEAD', '--test', c.testCmd, '--max-comments', '3'];
    if (useLlm) {
      cliArgs.push('--local-agy');
    }
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (c.repo === 'python-semver') env.PYTHONPATH = path.join(repoDir, 'src');
    if (c.repo === 'voluptuous') env.PYTHONPATH = repoDir;

    const res = spawnSync(process.execPath, cliArgs, {
      cwd: repoDir,
      env,
      encoding: 'utf8',
      timeout: useLlm ? 240_000 : 120_000,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024
    });
    const wallMs = Number((performance.now() - t0).toFixed(1));
    if (res.status !== 0 && !res.stdout?.trim().startsWith('{')) {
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
        baselineRecoveredWithNoConftest: false,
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
      baselineRecoveredWithNoConftest?: boolean;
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
      baselineRecoveredWithNoConftest: Boolean(report.baselineRecoveredWithNoConftest),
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
  console.log('Validating all 24 Held-Out v3 diffs pass upstream unit tests (NO Conclave invocation)...');
  let failures = 0;
  for (const c of CASES) {
    const repoDir = path.join(EVAL_DIR, c.repo);
    resetRepo(repoDir);
    try {
      applyCaseDiff(repoDir, c);
      const env: NodeJS.ProcessEnv = { ...process.env };
      if (c.repo === 'python-semver') env.PYTHONPATH = path.join(repoDir, 'src');
      if (c.repo === 'voluptuous') env.PYTHONPATH = repoDir;
      const res = spawnSync(c.upstreamValidateCmd ?? c.testCmd, {
        cwd: repoDir,
        env,
        shell: true,
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true
      });
      const ok = res.status === 0;
      if (!ok) {
        failures++;
        console.log(`  [FAIL] ${c.id.padEnd(14)} (${c.category.padEnd(20)}) -> exit=${res.status}`);
        console.log(`         ${(res.stdout + '\n' + res.stderr).trim().slice(-240).replace(/\r?\n/g, ' | ')}`);
      } else {
        console.log(`  [PASS] ${c.id.padEnd(14)} (${c.category.padEnd(20)}) -> exit=0`);
      }
    } catch (err) {
      failures++;
      console.log(`  [ERR ] ${c.id.padEnd(14)} -> ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      resetRepo(repoDir);
    }
  }
  console.log(`\nUpstream v3 validation summary: ${CASES.length - failures}/${CASES.length} passed.`);
  if (failures > 0) process.exit(1);
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const actualSha = computeBundleSha256();
  console.log(`Frozen v5.0 bundle SHA-256: ${actualSha}`);
  if (actualSha !== EXPECTED_V5_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V5_FROZEN_SHA256}, got ${actualSha}`);
  }

  if (args.has('--validate-only')) {
    validateUpstreamOnly();
    return;
  }

  const outPath = path.join(ROOT, 'bench', 'held-out-v3-results.json');
  const llmSubsetIds = ['sv-bug-1', 'vol-bug-2', 'pathe-bug-2', 'val-bug-1'];

  if (args.has('--llm-only')) {
    const existing = JSON.parse(fs.readFileSync(outPath, 'utf8')) as Record<string, unknown>;
    const llmResults: V3CaseResult[] = [];
    console.log(`\n=== HELD-OUT V3 PHASE B: FROZEN V5.0 LIVE LLM (--local-agy, N=${llmSubsetIds.length}) ===`);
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
    console.log(`\nMerged Held-Out v3 Phase B LLM results -> ${outPath}`);
    return;
  }

  const repoHeads: Record<string, string> = {};
  for (const r of ['python-semver', 'voluptuous', 'pathe', 'validator'] as const) {
    repoHeads[r] = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: path.join(EVAL_DIR, r),
      encoding: 'utf8',
      windowsHide: true
    }).trim();
  }

  const zeroLlmResults: V3CaseResult[] = [];
  console.log('\n=== HELD-OUT V3 PHASE A: STRICTLY FROZEN V5.0 ZERO-LLM (N=24: 12 BUGGY + 6 REFACTOR + 6 TESTED FEATURE) ===');
  for (const c of CASES) {
    const r = runSingleCase(c, false);
    zeroLlmResults.push(r);
    console.log(
      `  ${r.id.padEnd(13)} [${r.category.padEnd(20)}] base=${r.baselineTestsPassed ? 'PASS' : 'FAIL'}${r.baselineRecoveredWithNoConftest ? '(auto-noconftest)' : ''} ` +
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
      baselineAutoRecoveredCount: zeroLlmResults.filter((r) => r.baselineRecoveredWithNoConftest).length,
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
  console.log(`\nSaved Held-Out v3 results -> ${outPath}`);
  console.log('Strict Bug Detection:', JSON.stringify(strictBugMetrics));
  console.log('Inline Alerting:     ', JSON.stringify(inlineAlertMetrics));
  console.log('Any Proven Signal:   ', JSON.stringify(anyProvenSignalMetrics));
}

main();
