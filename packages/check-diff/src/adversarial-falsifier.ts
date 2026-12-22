/**
 * Conclave v16.0 — Tier-1 Execution-Guided Adversarial Spec-Falsification Engine (`adversarial-falsifier.ts`).
 *
 * Solves Regime R2-Omission (real-world PRs where an agent ships an incomplete/buggy fix PLUS a passing
 * happy-path test covering 100% of edited diff lines — where BOTH Zero-LLM diff-mutation AND Static
 * Frontier LLM diff review hit an empirical ceiling of F1 = 0.2500).
 *
 * Instead of asking an LLM "is this PR buggy?" (static opinion), Conclave inverts the LLM into a
 * mechanically gated adversarial falsifier executed through a strict 3-Gate Differential Oracle:
 *
 *   Gate 1 (Executable Failure on PR):
 *     Each generated falsification test MUST run and FAIL on unmodified `P_pr`. Passing tests are discarded.
 *   Gate 2 (Clean Semantic Failure Filter):
 *     Tests failing due to syntax errors, missing imports, missing DB tables, or wrong test-setup calls
 *     are mechanically discarded. Only genuine AssertionErrors or unhandled target-library crashes survive.
 *   Gate 3 (Differential Base-vs-PR Proof + Evidence-Grounded Skeptical Adjudication):
 *     Reverts the PR diff in an isolated shadow copy and re-runs the failing test on `P_base`:
 *       - Case A (`PASS on P_base` + `FAIL on P_pr`): 100% mechanically proven PR-introduced regression
 *         (`adversarial_regression`). Zero opinion needed!
 *       - Case B (`FAIL on P_base` + `FAIL on P_pr`): Candidate omission bug (`adversarial_omission`).
 *         Submitted with the REAL runtime traceback & assertion output to a strict skeptical adjudicator
 *         that REJECTS any speculative/out-of-scope test and promotes ONLY failures explicitly contradicting
 *         the issue/PR specification with confidence >= threshold.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AdversarialCandidateTest {
  id: string;
  targetHypothesis: string;
  testFileRelPath: string;
  testCode: string;
  category: 'regression' | 'omission' | 'boundary';
}

export interface AdversarialProvenFinding {
  id: string;
  bugClass: 'adversarial_regression' | 'adversarial_omission';
  filePath: string;
  lineStart: number;
  hypothesis: string;
  testFileRelPath: string;
  testCode: string;
  passedOnBase: boolean;
  failedOnPr: boolean;
  prFailureSummary: string;
  adjudicatorConfidence: number;
  adjudicatorRationale: string;
}

export interface AdversarialFalsificationResult {
  candidatesGenerated: number;
  gate1FailedOnPr: number;
  gate2CleanSemanticFailure: number;
  gate3ProvenRegressions: number;
  gate3ProvenOmissions: number;
  findings: AdversarialProvenFinding[];
  elapsedMs: number;
  llmCalls: number;
  error?: string;
}

export type AdversarialLlmCaller = (prompt: string, timeoutSec?: number) => Promise<string>;

export interface RunAdversarialFalsificationOptions {
  projectRoot: string;
  diffBaseRef: string;
  prIntent: string;
  unifiedDiff: string;
  changedSrcFiles: string[];
  existingAgentTestsText?: string;
  /** Compact excerpt from existing base-commit sibling tests (repo conventions, never hidden tests) */
  siblingTestContext?: string;
  /** Prior CEGIS round hypotheses already fixed (forces Round 2+ to hunt remaining edge cases) */
  priorRoundHypotheses?: string[];
  isPyProject: boolean;
  /** Function that runs a single standalone test file inside `cwd` and returns pass/fail + output */
  runSingleTestFile: (cwd: string, testRelPath: string) => Promise<{ passed: boolean; output: string }>;
  /** LLM text completion callback (OpenAI-compatible HTTP API or local `agy`) */
  callLlm: AdversarialLlmCaller;
  /** Maximum candidate falsification tests to generate (default: 4) */
  maxCandidates?: number;
  /** Minimum skeptical adjudicator confidence for Gate-3B omissions (default: 0.8) */
  minOmissionConfidence?: number;
  /** Optional Gate-3C intentional-change filter on PASS-on-base/FAIL-on-PR candidates (default: false for backward compat; set true for high-precision regression audits) */
  filterIntentionalChanges?: boolean;
  /** Optional: only surface differential regressions (PASS on base, FAIL on PR), skipping Case B omissions */
  regressionsOnly?: boolean;
  /** Optional custom test file path prefix (e.g., `tests/conclave_adv/tests.py` for Django) */
  testPathFactory?: (index: number) => string;
}

/**
 * Gate 2: Mechanically distinguishes genuine assertion / library crash failures from broken test setup.
 */
export function classifyTestFailureOutput(output: string, isPyProject: boolean): {
  isCleanSemanticFailure: boolean;
  failureClass: 'assertion' | 'runtime_crash' | 'broken_setup';
  summary: string;
} {
  const text = String(output ?? '');
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const tail = lines.slice(-12).join(' | ').slice(0, 320);

  // Hard reject broken test code / environment / fixture setup errors
  const brokenPatterns: RegExp[] = [
    /SyntaxError:/i,
    /IndentationError:/i,
    /ImportError:/i,
    /ModuleNotFoundError:/i,
    /NameError:/i,
    /No module named/i,
    /Cannot find module/i,
    /ERR_MODULE_NOT_FOUND/i,
    /OperationalError:\s*no such table/i,
    /AppRegistryNotReady/i,
    /ImproperlyConfigured/i,
    /Database access not allowed/i,
    /fixture '[^']+' not found/i,
    /ERRORS!|ERROR collecting/i,
    /TypeError:.*(?:takes \d+ positional argument|got an unexpected keyword argument|missing \d+ required positional)/i
  ];
  for (const pat of brokenPatterns) {
    if (pat.test(text)) {
      return { isCleanSemanticFailure: false, failureClass: 'broken_setup', summary: tail };
    }
  }

  // Accept clean assertion failures
  if (
    /AssertionError/i.test(text) ||
    /AssertionError \[ERR_ASSERTION\]/i.test(text) ||
    /\bFAIL:\s*test_/i.test(text) ||
    /assert\s+.+\s*==/i.test(text) ||
    /Expected values to be strictly/i.test(text) ||
    /expect\(received\)/i.test(text)
  ) {
    return { isCleanSemanticFailure: true, failureClass: 'assertion', summary: tail };
  }

  // Accept genuine unhandled runtime crashes inside production code (excluding setup errors above)
  if (
    isPyProject &&
    /(?:ValueError|KeyError|IndexError|AttributeError|ZeroDivisionError|RecursionError|NotImplementedError|TypeError):/.test(
      text
    ) &&
    !/test_conclave_adv|conclave_adv/.test(lines[lines.length - 1] ?? '')
  ) {
    return { isCleanSemanticFailure: true, failureClass: 'runtime_crash', summary: tail };
  }

  if (
    !isPyProject &&
    /(?:RangeError|TypeError|ReferenceError|Error):/.test(text) &&
    !/SyntaxError|ERR_MODULE_NOT_FOUND/.test(text)
  ) {
    return { isCleanSemanticFailure: true, failureClass: 'runtime_crash', summary: tail };
  }

  return { isCleanSemanticFailure: false, failureClass: 'broken_setup', summary: tail };
}

export function extractJsonFromLlmText(raw: string): unknown | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1]!.trim() : text;
  const firstArr = body.indexOf('[');
  const firstObj = body.indexOf('{');
  const start =
    firstArr >= 0 && (firstObj < 0 || firstArr < firstObj) ? firstArr : firstObj;
  if (start < 0) return null;
  const openCh = body[start];
  const closeCh = openCh === '[' ? ']' : '}';
  const end = body.lastIndexOf(closeCh);
  if (end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Parses adversarial candidate tests from BOTH:
 *   1. Delimited markdown blocks (`===TEST_CASE id=... category=... hypothesis=...===` + fenced code block)
 *      — immune to Python triple-quotes, backslashes, and regex escaping issues that break `JSON.parse`!
 *   2. JSON array fallback (backwards compatible with unit tests & structured-output endpoints).
 */
export function parseAdversarialCandidatesFromText(raw: string, maxCandidates: number): Array<{
  id: string;
  category: 'regression' | 'omission' | 'boundary';
  hypothesis: string;
  code: string;
}> {
  const out: Array<{
    id: string;
    category: 'regression' | 'omission' | 'boundary';
    hypothesis: string;
    code: string;
  }> = [];

  // 1. Primary: Delimited markdown blocks (zero JSON escaping needed for Python/TS code!)
  const blockRe =
    /===\s*TEST_CASE\b([^\n=]*)===\s*[\r\n]+```(?:python|py|typescript|ts|javascript|js|mjs)?\s*[\r\n]+([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = blockRe.exec(raw)) !== null && out.length < maxCandidates) {
    idx++;
    const header = m[1] ?? '';
    const code = (m[2] ?? '').trim();
    if (code.length < 30) continue;
    const idM = /id=([^\s|]+)/i.exec(header);
    const catM = /category=(regression|omission|boundary)/i.exec(header);
    const hypM = /hypothesis=(.+)$/i.exec(header.trim());
    out.push({
      id: idM?.[1]?.trim() || `adv_${idx}`,
      category: (catM?.[1]?.toLowerCase() as 'regression' | 'omission' | 'boundary') ?? 'omission',
      hypothesis: hypM?.[1]?.trim() || 'Adversarial spec falsification',
      code
    });
  }
  if (out.length > 0) return out;

  // 2. Fallback: JSON array
  const parsed = extractJsonFromLlmText(raw);
  if (Array.isArray(parsed)) {
    for (let i = 0; i < Math.min(parsed.length, maxCandidates); i++) {
      const row = parsed[i] as Record<string, unknown> | null;
      if (!row || typeof row.code !== 'string' || row.code.trim().length < 30) continue;
      out.push({
        id: String(row.id ?? `adv_${i + 1}`),
        category: row.category === 'regression' || row.category === 'boundary' ? row.category : 'omission',
        hypothesis: String(row.hypothesis ?? 'Adversarial spec falsification'),
        code: row.code.trim()
      });
    }
    if (out.length > 0) return out;
  }

  // 3. Last-resort fallback: bare fenced python/ts code blocks
  const fenceRe = /```(?:python|py|typescript|ts|javascript|js|mjs)\s*[\r\n]+([\s\S]*?)```/gi;
  while ((m = fenceRe.exec(raw)) !== null && out.length < maxCandidates) {
    const code = (m[1] ?? '').trim();
    if (code.length < 40) continue;
    out.push({
      id: `adv_${out.length + 1}`,
      category: 'omission',
      hypothesis: 'Adversarial falsification test extracted from fenced block',
      code
    });
  }
  return out;
}

export function buildAdversarialAttackPrompt(input: {
  prIntent: string;
  unifiedDiff: string;
  existingAgentTestsText?: string;
  siblingTestContext?: string;
  priorRoundHypotheses?: string[];
  isPyProject: boolean;
  maxCandidates: number;
  repoHint: string;
}): string {
  const langTag = input.isPyProject ? 'python' : 'ts';
  const langGuide = input.isPyProject
    ? input.repoHint.includes('django')
      ? `Write standalone Django SimpleTestCase (or TestCase without custom DB models) Python tests. Import ONLY real public modules from the repo.`
      : `Write standalone Python pytest/unittest test functions (def test_adversarial(): ...). Import ONLY real public modules from the repo.`
    : `Write standalone TypeScript/JS tests using node:test and node:assert/strict (or Vitest).`;

  const priorSection =
    input.priorRoundHypotheses && input.priorRoundHypotheses.length > 0
      ? `\n=== CEGIS ROUND 2+ RE-FALSIFICATION ===\nThe patch below was ALREADY repaired to fix these prior findings:\n${input.priorRoundHypotheses.map((h, i) => `  ${i + 1}. ${h}`).join('\n')}\nDo NOT repeat fixed checks. Hunt specifically for ANY REMAINING edge case, return-type mismatch (e.g., int vs str, None vs ''), sibling class, or subtle regression STILL present in the UPDATED diff!\n`
      : '';

  return [
    `You are an ADVERSARIAL SPEC-FALSIFICATION ENGINE testing a Pull Request whose CI tests currently PASS.`,
    `Your goal is NOT to give an opinion. Synthesize ${input.maxCandidates} concrete, minimal, executable unit tests that FALSIFY the PR if and only if:`,
    `  1. [regression] The PR accidentally broke a valid existing behavior (PASSES on base commit, FAILS on PR), OR`,
    `  2. [omission] The PR is an INCOMPLETE fix that satisfies the author's happy-path test but FAILS an explicit requirement, sibling type, subclass, return-type convention, edge case, or round-trip directly described in the ISSUE below.`,
    ``,
    `STRICT RULES:`,
    `- ${langGuide}`,
    `- Every test MUST be 100% grounded in the ISSUE statement or existing documented repo conventions. NEVER invent unrelated features or speculative APIs.`,
    `- Keep each test minimal (< 35 lines), self-contained, deterministic, and fast (< 2s).`,
    `- Output ONLY ${input.maxCandidates} delimited blocks in this EXACT format (NO JSON wrapper):`,
    ``,
    `===TEST_CASE id=adv_1 category=omission hypothesis=Short one-line description===`,
    `\`\`\`${langTag}`,
    `# complete runnable test file content`,
    `\`\`\``,
    priorSection,
    `=== ISSUE / PR SPECIFICATION ===`,
    input.prIntent.slice(0, 2600),
    ``,
    `=== PR UNIFIED DIFF ===`,
    input.unifiedDiff.slice(0, 4800),
    input.siblingTestContext
      ? `\n=== EXISTING REPO SIBLING TEST CONVENTIONS (BASE COMMIT) ===\n${input.siblingTestContext.slice(0, 2200)}`
      : '',
    input.existingAgentTestsText
      ? `\n=== EXISTING / AGENT TESTS (ALREADY PASSING ON PR) ===\n${input.existingAgentTestsText.slice(0, 1800)}`
      : ''
  ].join('\n');
}

export function buildRegressionAuthenticityPrompt(input: {
  prIntent: string;
  unifiedDiff: string;
  hypothesis: string;
  testCode: string;
  prFailureOutput: string;
}): string {
  return [
    `You are a STRICT REGRESSION AUTHENTICITY FILTER. An adversarial test PASSED on the base commit and FAILED on the PR.`,
    `Determine whether this failure is a GENUINE UNINTENDED REGRESSION introduced by the PR, or merely a test asserting the OLD BUGGY behavior that the ISSUE explicitly asked to change.`,
    ``,
    `Mark genuineRegression: true ONLY IF:`,
    `  - The PR caused an unhandled crash/exception on valid input that worked on base, OR`,
    `  - The PR broke an orthogonal / unrelated valid behavior or API invariant that the ISSUE did NOT ask to break.`,
    `Mark genuineRegression: false IF:`,
    `  - The test simply asserts the old pre-fix buggy behavior that the ISSUE explicitly asked to replace.`,
    ``,
    `Reply with ONLY a single JSON object:`,
    `{"genuineRegression": true|false, "confidence": 0.0-1.0, "rationale": "one concise sentence"}`,
    ``,
    `=== ISSUE ===`,
    input.prIntent.slice(0, 2000),
    ``,
    `=== PR DIFF ===`,
    input.unifiedDiff.slice(0, 3000),
    ``,
    `=== FAILING TEST (PASSES ON BASE, FAILS ON PR) ===`,
    `Hypothesis: ${input.hypothesis}`,
    input.testCode.slice(0, 1800),
    ``,
    `=== FAILURE ON PR ===`,
    input.prFailureOutput.slice(-800)
  ].join('\n');
}

export function buildSkepticalOmissionJudgePrompt(input: {
  prIntent: string;
  unifiedDiff: string;
  hypothesis: string;
  testCode: string;
  prFailureOutput: string;
  baseFailureOutput: string;
}): string {
  return [
    `You are a STRICT, SKEPTICAL VERIFICATION ADJUDICATOR. Your job is to PREVENT FALSE POSITIVES.`,
    `An adversarial test FAILED on BOTH the base commit and the PR commit. It is either:`,
    `  - A GENUINE OMISSION BUG: the ISSUE explicitly requires a behavior/edge-case/sibling-case that the PR diff failed to handle, and this test cleanly proves the PR still violates the ISSUE.`,
    `  - A FALSE POSITIVE / INVALID TEST: the test uses wrong API signatures, wrong test setup, demands behavior NOT requested by the ISSUE, misinterprets the ISSUE, or tests something intentionally out of scope.`,
    ``,
    `DEFAULT TO REJECT (genuineOmissionBug: false) unless the runtime assertion failure PROVES an unambiguous violation of the ISSUE.`,
    `Reply with ONLY a single JSON object:`,
    `{"genuineOmissionBug": true|false, "confidence": 0.0-1.0, "rationale": "one crisp sentence citing the issue and failure"}`,
    ``,
    `=== ISSUE ===`,
    input.prIntent.slice(0, 2200),
    ``,
    `=== PR DIFF ===`,
    input.unifiedDiff.slice(0, 3200),
    ``,
    `=== ADVERSARIAL HYPOTHESIS & TEST ===`,
    `Hypothesis: ${input.hypothesis}`,
    input.testCode.slice(0, 1800),
    ``,
    `=== ACTUAL RUNTIME FAILURE ON PR ===`,
    input.prFailureOutput.slice(-900),
    ``,
    `=== ACTUAL RUNTIME FAILURE ON BASE ===`,
    input.baseFailureOutput.slice(-500)
  ].join('\n');
}

/**
 * Creates a lightweight copy/worktree of the repo at `diffBaseRef` (or applies reverse diff in a temp copy)
 * for Gate 3 differential base-vs-PR execution without mutating the caller's working tree.
 */
async function executeTestOnBaseRef(
  projectRoot: string,
  diffBaseRef: string,
  testRelPath: string,
  testCode: string,
  runSingleTestFile: (cwd: string, testRelPath: string) => Promise<{ passed: boolean; output: string }>
): Promise<{ passed: boolean; output: string }> {
  // Fast & safe: temporarily stash/reverse-apply ONLY the diff in an isolated git worktree!
  const tmpWorktree = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-adv-base-'));
  let worktreeAdded = false;
  try {
    execFileSync('git', ['worktree', 'add', '--detach', '--force', tmpWorktree, diffBaseRef], {
      cwd: projectRoot,
      stdio: 'pipe'
    });
    worktreeAdded = true;

    // Symlink node_modules if present so TS tests run fast without copying
    const srcNm = path.join(projectRoot, 'node_modules');
    const dstNm = path.join(tmpWorktree, 'node_modules');
    if (fsSync.existsSync(srcNm) && !fsSync.existsSync(dstNm)) {
      try {
        await fs.symlink(srcNm, dstNm, process.platform === 'win32' ? 'junction' : 'dir');
      } catch {
        // ignore
      }
    }

    const absTest = path.join(tmpWorktree, testRelPath);
    await fs.mkdir(path.dirname(absTest), { recursive: true });
    if (testRelPath.endsWith('.py') && testRelPath.includes('tests/')) {
      const initFile = path.join(path.dirname(absTest), '__init__.py');
      if (!fsSync.existsSync(initFile)) {
        await fs.writeFile(initFile, '', 'utf8');
      }
    }
    await fs.writeFile(absTest, testCode, 'utf8');
    return await runSingleTestFile(tmpWorktree, testRelPath);
  } catch (err) {
    return { passed: false, output: `BASE_WORKTREE_ERROR: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    if (worktreeAdded) {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', tmpWorktree], { cwd: projectRoot, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }
    await fs.rm(tmpWorktree, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function runAdversarialSpecFalsification(
  opts: RunAdversarialFalsificationOptions
): Promise<AdversarialFalsificationResult> {
  const t0 = Date.now();
  const maxCandidates = opts.maxCandidates ?? 4;
  const minOmissionConfidence = opts.minOmissionConfidence ?? 0.8;
  let llmCalls = 0;

  if (!opts.prIntent.trim() || !opts.unifiedDiff.trim()) {
    return {
      candidatesGenerated: 0,
      gate1FailedOnPr: 0,
      gate2CleanSemanticFailure: 0,
      gate3ProvenRegressions: 0,
      gate3ProvenOmissions: 0,
      findings: [],
      elapsedMs: Date.now() - t0,
      llmCalls: 0
    };
  }

  const repoHint = opts.changedSrcFiles.join(' ').toLowerCase();
  const attackPrompt = buildAdversarialAttackPrompt({
    prIntent: opts.prIntent,
    unifiedDiff: opts.unifiedDiff,
    existingAgentTestsText: opts.existingAgentTestsText,
    siblingTestContext: opts.siblingTestContext,
    priorRoundHypotheses: opts.priorRoundHypotheses,
    isPyProject: opts.isPyProject,
    maxCandidates,
    repoHint
  });

  llmCalls++;
  let rawAttack = await opts.callLlm(attackPrompt, 90);
  let rawCandidates = parseAdversarialCandidatesFromText(rawAttack, maxCandidates);
  if (rawCandidates.length === 0) {
    llmCalls++;
    rawAttack = await opts.callLlm(attackPrompt, 90);
    rawCandidates = parseAdversarialCandidatesFromText(rawAttack, maxCandidates);
  }
  if (rawCandidates.length === 0) {
    return {
      candidatesGenerated: 0,
      gate1FailedOnPr: 0,
      gate2CleanSemanticFailure: 0,
      gate3ProvenRegressions: 0,
      gate3ProvenOmissions: 0,
      findings: [],
      elapsedMs: Date.now() - t0,
      llmCalls,
      error: 'LLM_ATTACK_PARSE_FAILED'
    };
  }

  const candidates: AdversarialCandidateTest[] = rawCandidates.map((row, i) => {
    const defaultRel = opts.isPyProject
      ? repoHint.includes('django')
        ? `tests/conclave_adv_${i}/tests.py`
        : `test_conclave_adv_${i}.py`
      : `test/conclave_adv_${i}.test.mjs`;
    return {
      id: row.id,
      category: row.category,
      targetHypothesis: row.hypothesis,
      testFileRelPath: opts.testPathFactory ? opts.testPathFactory(i) : defaultRel,
      testCode: row.code
    };
  });

  let gate1FailedOnPr = 0;
  let gate2CleanSemanticFailure = 0;
  let gate3ProvenRegressions = 0;
  let gate3ProvenOmissions = 0;
  const findings: AdversarialProvenFinding[] = [];
  const primaryFile = opts.changedSrcFiles[0] ?? 'unknown';

  for (const cand of candidates) {
    const absPrTest = path.join(opts.projectRoot, cand.testFileRelPath);
    const prDir = path.dirname(absPrTest);
    const createdDir = !fsSync.existsSync(prDir);

    try {
      await fs.mkdir(prDir, { recursive: true });
      if (cand.testFileRelPath.endsWith('.py') && cand.testFileRelPath.includes('tests/')) {
        const initFile = path.join(prDir, '__init__.py');
        if (!fsSync.existsSync(initFile)) {
          await fs.writeFile(initFile, '', 'utf8');
        }
      }
      await fs.writeFile(absPrTest, cand.testCode, 'utf8');

      // GATE 1: Execute on unmodified P_pr (must FAIL on PR)
      const prRun = await opts.runSingleTestFile(opts.projectRoot, cand.testFileRelPath);
      if (prRun.passed) {
        continue;
      }
      gate1FailedOnPr++;

      // GATE 2: Clean Semantic Failure Filter (reject broken imports/syntax/fixtures)
      const cls = classifyTestFailureOutput(prRun.output, opts.isPyProject);
      if (!cls.isCleanSemanticFailure) {
        continue;
      }
      gate2CleanSemanticFailure++;

      // GATE 3: Differential Base-vs-PR Execution in isolated git worktree
      const baseRun = await executeTestOnBaseRef(
        opts.projectRoot,
        opts.diffBaseRef,
        cand.testFileRelPath,
        cand.testCode,
        opts.runSingleTestFile
      );

      if (baseRun.passed) {
        // CASE A: PASS on P_base, FAIL on P_pr => Differential Regression Candidate!
        let regConf = 1.0;
        let regRationale = 'Mechanically proven differential regression: PASSES on base commit and FAILS on PR.';
        if (opts.filterIntentionalChanges) {
          llmCalls++;
          const authPrompt = buildRegressionAuthenticityPrompt({
            prIntent: opts.prIntent,
            unifiedDiff: opts.unifiedDiff,
            hypothesis: cand.targetHypothesis,
            testCode: cand.testCode,
            prFailureOutput: prRun.output
          });
          const rawAuth = await opts.callLlm(authPrompt, 60);
          const authObj = extractJsonFromLlmText(rawAuth) as {
            genuineRegression?: boolean;
            confidence?: number;
            rationale?: string;
          } | null;
          if (!authObj || authObj.genuineRegression !== true || Number(authObj.confidence ?? 0) < 0.75) {
            continue;
          }
          regConf = Number(authObj.confidence ?? 0.9);
          regRationale = String(authObj.rationale ?? regRationale);
        }
        gate3ProvenRegressions++;
        findings.push({
          id: cand.id,
          bugClass: 'adversarial_regression',
          filePath: primaryFile,
          lineStart: 1,
          hypothesis: cand.targetHypothesis,
          testFileRelPath: cand.testFileRelPath,
          testCode: cand.testCode,
          passedOnBase: true,
          failedOnPr: true,
          prFailureSummary: cls.summary,
          adjudicatorConfidence: regConf,
          adjudicatorRationale: regRationale
        });
        continue;
      }

      if (opts.regressionsOnly) {
        continue;
      }

      // CASE B: FAIL on both P_base and P_pr => Evidence-Grounded Skeptical Adjudicator
      llmCalls++;
      const judgePrompt = buildSkepticalOmissionJudgePrompt({
        prIntent: opts.prIntent,
        unifiedDiff: opts.unifiedDiff,
        hypothesis: cand.targetHypothesis,
        testCode: cand.testCode,
        prFailureOutput: prRun.output,
        baseFailureOutput: baseRun.output
      });
      const rawJudge = await opts.callLlm(judgePrompt, 60);
      const judgeObj = extractJsonFromLlmText(rawJudge) as {
        genuineOmissionBug?: boolean;
        confidence?: number;
        rationale?: string;
      } | null;

      const conf = Number(judgeObj?.confidence ?? 0);
      if (judgeObj?.genuineOmissionBug === true && conf >= minOmissionConfidence) {
        gate3ProvenOmissions++;
        findings.push({
          id: cand.id,
          bugClass: 'adversarial_omission',
          filePath: primaryFile,
          lineStart: 1,
          hypothesis: cand.targetHypothesis,
          testFileRelPath: cand.testFileRelPath,
          testCode: cand.testCode,
          passedOnBase: false,
          failedOnPr: true,
          prFailureSummary: cls.summary,
          adjudicatorConfidence: conf,
          adjudicatorRationale: String(judgeObj.rationale ?? 'Verified omission against issue specification.')
        });
      }
    } finally {
      await fs.rm(absPrTest, { force: true }).catch(() => undefined);
      if (createdDir) {
        await fs.rm(prDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  return {
    candidatesGenerated: candidates.length,
    gate1FailedOnPr,
    gate2CleanSemanticFailure,
    gate3ProvenRegressions,
    gate3ProvenOmissions,
    findings,
    elapsedMs: Date.now() - t0,
    llmCalls
  };
}

/**
 * Helper to create a local `agy` CLI caller for zero-API-key experimentation.
 * Supports explicit model selection (e.g. "Gemini Neon (High)", "Gemini Carbon (High)")
 * while automatically omitting `--effort` when the model name embeds its own effort tier.
 */
export function createAgyAdversarialCaller(
  agyBin = 'agy',
  effort: 'low' | 'medium' | 'high' = 'low',
  model?: string
): AdversarialLlmCaller {
  return async (prompt: string, timeoutSec = 120): Promise<string> => {
    const isHighReasoning = Boolean(model && /\((?:High|XHigh)\)$/i.test(model.trim()));
    const effectiveTimeout = isHighReasoning ? Math.max(timeoutSec, 210) : Math.max(timeoutSec, 120);
    const cliArgs = ['-p', prompt];
    if (model && model.trim()) {
      cliArgs.push('--model', model.trim());
      if (!/\((?:Low|Medium|High|XHigh)\)$/i.test(model.trim())) {
        cliArgs.push('--effort', effort);
      }
    } else {
      cliArgs.push('--effort', effort);
    }
    cliArgs.push('--output-format', 'text', '--disable-slash-commands', '--print-timeout', `${effectiveTimeout}s`);
    const proc = spawnSync(agyBin, cliArgs, { encoding: 'utf8', timeout: (effectiveTimeout + 25) * 1000 });
    return String(proc.stdout ?? '').trim();
  };
}
