/**
 * Mechanically Verified Latent Production-Bug Detector (`PROVEN_PRODUCTION_BUG`).
 *
 * Extends Conclave's "Verify, Don't Opine" philosophy from proving test gaps to proving real
 * latent bugs on UNMODIFIED code inside under-tested surviving-mutant branches:
 *   1. Inspects the unmodified function enclosing each surviving non-equivalent mutant.
 *   2. Generates candidate repro scripts (via high-precision deterministic bug-class probes
 *      AND optional LLM Bug-Repro Proposer).
 *   3. Mechanically executes each repro against the UNMODIFIED repository inside an isolated worker.
 *   4. ONLY promotes a finding to `PROVEN_PRODUCTION_BUG` when the repro genuinely triggers a real
 *      runtime crash (`TypeError`, `ValueError`, `IndexError`, etc.) or `AssertionError` on unmodified
 *      code — silently discarding any repro that passes or fails with import/syntax errors!
 */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { discoverPythonToolchain } from './ast-mutators.js';
import type { VerifiedBugFix } from './fix-verifier.js';
import { runTestInDir } from './warm-runners.js';

export interface BugCandidateRepro {
  filePath: string;
  line: number;
  title: string;
  bugClass: string;
  explanation: string;
  reproLanguage: 'python' | 'ts' | 'go' | 'rust' | 'http' | 'infra';
  reproCode: string;
  source:
    | 'deterministic_probe'
    | 'llm_bug_hunter'
    | 'active_fuzzer'
    | 'differential_jittest'
    | 'stateful_http_probe'
    | 'infra_contract_gate';
}

export interface ProvenProductionBug extends BugCandidateRepro {
  verdict: 'PROVEN_PRODUCTION_BUG';
  failureKind: 'UNHANDLED_EXCEPTION' | 'ASSERTION_FAILED';
  errorSignature: string;
  reproOutputExcerpt: string;
  durationMs: number;
  /** Mechanically verified 1-click fix (repro PASSES + full test suite PASSES 100%) */
  verifiedFix?: VerifiedBugFix;
}

export interface BugReproProposerInput {
  filePath: string;
  line: number;
  functionSnippet: string;
  survivingMutantDescription: string;
  prIntent?: string;
  /** Compact cross-file imported contracts & call-sites from repo-context.ts */
  crossFileContext?: string;
  /** Populated on turn 2 when attempt 1 failed with an import/syntax error for bounded self-repair */
  previousAttemptError?: string;
}

export type BugReproProposer = (input: BugReproProposerInput) => Promise<BugCandidateRepro[]>;

const BROKEN_REPRO_ERRORS = [
  /\bModuleNotFoundError\b/,
  /\bImportError\b/,
  /\bSyntaxError\b/,
  /\bIndentationError\b/,
  /\bNameError\b/,
  /\bERR_MODULE_NOT_FOUND\b/,
  /\bCannot find module\b/,
  /\bCannot find package\b/
];

const REAL_RUNTIME_CRASH_RE =
  /\b(TypeError|ValueError|IndexError|KeyError|ZeroDivisionError|AttributeError|OverflowError|RecursionError|RuntimeError|RangeError|URIError)\b/;

/**
 * Extracts the unmodified enclosing function (up to 45 lines) around `targetLine`.
 */
export function extractEnclosingFunctionContext(
  content: string,
  targetLine: number
): { startLine: number; endLine: number; fnName?: string; snippet: string } {
  const lines = content.split(/\r?\n/);
  const idx = Math.max(0, Math.min(lines.length - 1, targetLine - 1));
  let start = idx;
  let fnName: string | undefined;

  for (let i = idx; i >= Math.max(0, idx - 35); i--) {
    const l = lines[i]!;
    const pyDef = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(l);
    if (pyDef) {
      start = i;
      fnName = pyDef[1];
      break;
    }
    const tsFn = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_]\w*)\s*\(/.exec(l);
    if (tsFn) {
      start = i;
      fnName = tsFn[1];
      break;
    }
  }

  let end = Math.min(lines.length, start + 45);
  const startLineText = lines[start] ?? '';
  if (/^\s*(?:async\s+)?def\s+/.test(startLineText)) {
    const defIndent = /^(\s*)/.exec(startLineText)?.[1]?.length ?? 0;
    for (let j = start + 1; j < end; j++) {
      const l = lines[j]!;
      const trimmed = l.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const ind = /^(\s*)/.exec(l)?.[1]?.length ?? 0;
      if (ind <= defIndent) {
        end = j;
        break;
      }
    }
  }
  return {
    startLine: start + 1,
    endLine: end,
    fnName,
    snippet: lines.slice(start, end).join('\n')
  };
}

function resolvePythonImportModule(filePath: string): { pyRoot: string; moduleName: string } | null {
  if (!filePath.endsWith('.py')) return null;
  const norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  let pyRoot = '.';
  let relMod = norm;
  if (norm.startsWith('src/')) {
    pyRoot = 'src';
    relMod = norm.slice(4);
  }
  relMod = relMod.replace(/\.py$/, '');
  if (relMod.endsWith('/__init__')) {
    relMod = relMod.slice(0, -'/__init__'.length);
  }
  const moduleName = relMod.split('/').filter(Boolean).join('.');
  if (!moduleName) return null;
  return { pyRoot, moduleName };
}

/**
 * High-precision deterministic bug-class probes derived from real unfixed OSS bugs
 * (e.g. Python 3 `bytes[0] != "<"`, unguarded `search in str`, mixed-type `<` comparator).
 */
export function synthesizeDeterministicBugProbes(input: {
  filePath: string;
  line: number;
  fileContent: string;
}): BugCandidateRepro[] {
  const probes: BugCandidateRepro[] = [];
  const ctx = extractEnclosingFunctionContext(input.fileContent, input.line);
  const code = ctx.snippet;

  if (input.filePath.endsWith('.py')) {
    const modInfo = resolvePythonImportModule(input.filePath);
    if (!modInfo || !ctx.fnName) return probes;

    // 1. Python 3 bytes indexing compared to str literal:
    //    `isinstance(x, (str, bytes))` + `x[0] != "<"` (e.g. psf/requests guess_filename)
    const bytesIdxMatch =
      /isinstance\s*\(\s*(\w+)\s*,\s*\(\s*(?:str\s*,\s*bytes|bytes\s*,\s*str)\s*\)\s*\)[\s\S]{0,120}?\1\[(?:0|-1)\]\s*[!=]=\s*["']([^"']+)["']/.exec(
        code
      );
    if (bytesIdxMatch) {
      const sentinelChar = bytesIdxMatch[2] ?? '<';
      const endChar = sentinelChar === '<' ? '>' : sentinelChar;
      const sampleStr = `${sentinelChar}stdin${endChar}`;
      const sampleBytes = `b"${sampleStr}"`;
      probes.push({
        filePath: input.filePath,
        line: input.line,
        title: `Python 3 \`bytes\` indexing compared against \`str\` in \`${ctx.fnName}()\``,
        bugClass: 'python3_bytes_str_index_bug',
        explanation:
          `\`${ctx.fnName}\` accepts \`(str, bytes)\` but indexes \`[0]\`/\`[-1]\` and compares against a \`str\` literal. ` +
          `In Python 3, indexing \`bytes\` yields an \`int\`, so \`int != str\` is always \`True\`, breaking the guard for \`bytes\` inputs.`,
        reproLanguage: 'python',
        source: 'deterministic_probe',
        reproCode: [
          'from types import SimpleNamespace',
          `from ${modInfo.moduleName} import ${ctx.fnName}`,
          `s_out = ${ctx.fnName}(SimpleNamespace(name=${JSON.stringify(sampleStr)}))`,
          `b_out = ${ctx.fnName}(SimpleNamespace(name=${sampleBytes}))`,
          `assert (s_out is None) == (b_out is None), f"str returned {s_out!r} but bytes returned {b_out!r}"`
        ].join('\n')
      });
    }

    // 2. Python `in` operator on a parameter accepting `string` without guarding search type
    //    (e.g. jmespath `_func_contains`)
    if (
      /def\s+\w*contains\w*\s*\([^)]*,\s*(\w+)\s*,\s*(\w+)\s*\)/.test(code) &&
      /\breturn\s+\w+\s+in\s+\w+\b/.test(code) &&
      !/isinstance\s*\(/.test(code)
    ) {
      probes.push({
        filePath: input.filePath,
        line: input.line,
        title: `Unguarded \`in\` substring check on \`str\` crashes with \`TypeError\` in \`${ctx.fnName}()\``,
        bugClass: 'unguarded_str_containment_crash',
        explanation:
          `\`${ctx.fnName}\` executes \`search in subject\` directly without verifying \`isinstance(search, str)\` when \`subject\` is a \`str\`, crashing with \`TypeError\` on non-string search targets.`,
        reproLanguage: 'python',
        source: 'deterministic_probe',
        reproCode: [
          `import ${modInfo.moduleName} as mod`,
          'fn = None',
          'for attr in dir(mod):',
          '    obj = getattr(mod, attr)',
          `    if callable(obj) and attr == ${JSON.stringify(ctx.fnName)}:`,
          '        fn = obj',
          '        break',
          '    if isinstance(obj, type) and hasattr(obj, ' + JSON.stringify(ctx.fnName) + '):',
          `        fn = getattr(obj(), ${JSON.stringify(ctx.fnName)})`,
          '        break',
          'assert fn is not None',
          'res = fn("foobar", 123)',
          'assert res is False'
        ].join('\n')
      });
    }
  }

  return probes;
}

export interface BugReproVerificationDetail {
  proven: ProvenProductionBug | null;
  brokenReproError?: string;
}

/**
 * Mechanically runs a candidate repro script against the UNMODIFIED repository inside `workerDir`.
 * Returns `proven` ONLY when the repro triggers a real runtime crash or assertion failure on unmodified code,
 * plus `brokenReproError` if an LLM repro failed due to a repairable import/syntax/name error.
 */
export async function executeAndVerifyBugReproDetailed(input: {
  workerDir: string;
  candidate: BugCandidateRepro;
  pyBin?: string;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<BugReproVerificationDetail> {
  const { candidate, workerDir } = input;
  const isPy = candidate.reproLanguage === 'python';
  const scriptName = isPy ? '.conclave_bug_repro.py' : '.conclave_bug_repro.mts';
  const scriptAbs = path.join(workerDir, scriptName);

  const hasSrc = fsSync.existsSync(path.join(workerDir, 'src'));
  const pyRoot = hasSrc ? 'src' : '.';
  const bin = isPy ? (input.pyBin ?? discoverPythonToolchain().pythonBin ?? 'python') : process.execPath;

  const wrappedCode = isPy
    ? `import os, sys\nsys.path.insert(0, os.path.abspath(${JSON.stringify(pyRoot)}))\n${candidate.reproCode}\n`
    : candidate.reproCode;

  const args = isPy ? [scriptName] : ['--experimental-strip-types', scriptName];

  await fs.writeFile(scriptAbs, wrappedCode, 'utf8');
  try {
    const res = await runTestInDir(workerDir, bin, args, input.timeoutMs, input.extraEnv);
    if (res.passed || res.timedOut) {
      return { proven: null };
    }

    const out = res.output;
    if (BROKEN_REPRO_ERRORS.some((rx) => rx.test(out))) {
      return { proven: null, brokenReproError: out.slice(-400) };
    }

    const crashMatch = REAL_RUNTIME_CRASH_RE.exec(out);
    const isAssertion = /\bAssertionError\b|\bERR_ASSERTION\b/.test(out);
    if (!crashMatch && !isAssertion) {
      return { proven: null };
    }

    const lines = out.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const errorSignature =
      lines.find((l) => (crashMatch ? l.includes(crashMatch[1]!) : /AssertionError|ERR_ASSERTION/.test(l))) ??
      lines[lines.length - 1] ??
      'Runtime failure';

    return {
      proven: {
        ...candidate,
        verdict: 'PROVEN_PRODUCTION_BUG',
        failureKind: crashMatch ? 'UNHANDLED_EXCEPTION' : 'ASSERTION_FAILED',
        errorSignature: errorSignature.trim().slice(0, 220),
        reproOutputExcerpt: lines.slice(-6).join('\n').slice(0, 600),
        durationMs: res.durationMs
      }
    };
  } finally {
    await fs.rm(scriptAbs, { force: true }).catch(() => undefined);
  }
}

export async function executeAndVerifyBugRepro(input: {
  workerDir: string;
  candidate: BugCandidateRepro;
  pyBin?: string;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<ProvenProductionBug | null> {
  const detail = await executeAndVerifyBugReproDetailed(input);
  return detail.proven;
}
