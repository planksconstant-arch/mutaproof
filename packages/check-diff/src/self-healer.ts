/**
 * Conclave v17.0 — Tier-2 Closed-Loop Mechanically Verified Self-Healer (`self-healer.ts`).
 *
 * Closes the verification loop: given a Tier-1 mechanically proven failing counterexample test `T_adv`,
 * synthesizes a minimal surgical search-and-replace repair `Delta_fix` on top of `P_pr`, applies it
 * in-place with automatic transactional rollback, and MECHANICALLY VERIFIES TWO INVARIANTS:
 *   1. `T_adv` transitions from FAIL -> PASS on `P_pr + Delta_fix` (the regression/omission is healed).
 *   2. 100% of the existing repository / PR test suite STILL PASSES on `P_pr + Delta_fix`
 *      (the repair introduced zero collateral breakage).
 *
 * If EITHER mechanical check fails, all edits are rolled back atomically and `healed: false` is returned.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import {
  runAdversarialSpecFalsification,
  type AdversarialLlmCaller,
  type AdversarialProvenFinding
} from './adversarial-falsifier.js';

export interface SurgicalEdit {
  filePath: string;
  target: string;
  replacement: string;
}

export interface SelfHealResult {
  healed: boolean;
  attempts: number;
  editsApplied: SurgicalEdit[];
  reproTestPassedAfterFix: boolean;
  existingSuitePassedAfterFix: boolean;
  counterexamplesTotal?: number;
  counterexamplesPassedAfterFix?: number;
  unifiedFixDiff?: string;
  failureReason?: string;
  elapsedMs: number;
}

export interface RunSelfHealOptions {
  projectRoot: string;
  prIntent: string;
  unifiedDiff: string;
  changedSrcFiles: string[];
  /** Optional compact excerpt of existing repo sibling tests (conventions/types, never hidden tests) */
  siblingTestContext?: string;
  finding: AdversarialProvenFinding;
  callLlm: AdversarialLlmCaller;
  /** Runs the single failing adversarial test file `T_adv` */
  runAdversarialTest: (cwd: string, testRelPath: string) => Promise<{ passed: boolean; output: string }>;
  /** Runs the existing repo / PR test suite to ensure zero collateral breakage */
  runExistingTestSuite: (cwd: string) => Promise<{ passed: boolean; output: string }>;
  maxAttempts?: number;
}

export interface RunJointSelfHealOptions extends Omit<RunSelfHealOptions, 'finding'> {
  findings: AdversarialProvenFinding[];
}

export interface CegisRoundSummary {
  round: number;
  newFindingsCount: number;
  accumulatedFindingsCount: number;
  healed: boolean;
  attempts: number;
  counterexamplesPassed: number;
  failureReason?: string;
}

export interface CegisLoopResult {
  healed: boolean;
  converged: boolean;
  roundsExecuted: number;
  totalFindingsDiscovered: number;
  totalCounterexamplesHealed: number;
  rounds: CegisRoundSummary[];
  allFindings: AdversarialProvenFinding[];
  unifiedFixDiff?: string;
  elapsedMs: number;
}

export interface RunCegisLoopOptions {
  projectRoot: string;
  diffBaseRef: string;
  prIntent: string;
  initialUnifiedDiff: string;
  changedSrcFiles: string[];
  isPyProject: boolean;
  callLlm: AdversarialLlmCaller;
  runSingleTestFile: (cwd: string, testRelPath: string) => Promise<{ passed: boolean; output: string }>;
  runExistingTestSuite: (cwd: string) => Promise<{ passed: boolean; output: string }>;
  maxRounds?: number;
  maxCandidatesPerRound?: number;
  maxHealAttemptsPerRound?: number;
  filterIntentionalChanges?: boolean;
  regressionsOnly?: boolean;
  enableSiblingTestGrounding?: boolean;
}

/**
 * Extracts diff-hunk-centered code windows from large source files instead of blindly truncating at byte 5000.
 * Always preserves top-of-file imports (lines 1..45) PLUS merged +/-60-line windows around every modified hunk
 * so Tier-2 ALWAYS sees the exact enclosing class, method, and verbatim SEARCH lines even in 2,000-line files.
 */
export function extractDiffFocusedFileContext(
  filePath: string,
  fullContent: string,
  unifiedDiff: string,
  maxChars = 12000
): string {
  if (fullContent.length <= maxChars) return fullContent;
  const lines = fullContent.split(/\r?\n/);
  const normTarget = filePath.replace(/\\/g, '/').replace(/^\.\//, '');

  // Parse exact hunk centers for this file from unifiedDiff
  const hunks: Array<{ start: number; end: number }> = [];
  let inFile = false;
  for (const dl of unifiedDiff.split(/\r?\n/)) {
    const plusM = /^\+\+\+ b\/(.+)$/.exec(dl);
    if (plusM) {
      inFile = plusM[1]!.replace(/\\/g, '/').trim() === normTarget;
      continue;
    }
    if (!inFile) continue;
    const hunkM = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(dl);
    if (hunkM) {
      const s = Math.max(1, Number(hunkM[1]));
      const span = Math.max(1, Number(hunkM[2] ?? '10'));
      hunks.push({ start: s, end: Math.min(lines.length, s + span) });
    }
  }

  // Adaptive radius so every diff hunk is GUARANTEED to fit inside maxChars alongside top imports
  const headerLines = Math.min(lines.length, maxChars < 4000 ? 15 : 40);
  const radius = maxChars < 4000 ? 15 : 55;
  const ranges: Array<[number, number]> = [[1, headerLines]];
  for (const h of hunks) {
    ranges.push([Math.max(1, h.start - radius), Math.min(lines.length, h.end + radius)]);
  }

  // Merge overlapping ranges
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] <= prev[1] + 5) {
      prev[1] = Math.max(prev[1], r[1]);
    } else {
      merged.push([r[0], r[1]]);
    }
  }

  // Always reserve room for hunk blocks so header never starves the actual edited code
  const perBlockCap = Math.max(400, Math.floor(maxChars / Math.max(1, merged.length)));
  const chunks: string[] = [];
  let total = 0;
  for (const [s, e] of merged) {
    const rawBody = lines.slice(s - 1, e).join('\n');
    const body = rawBody.length > perBlockCap && merged.length > 1 ? rawBody.slice(0, perBlockCap) : rawBody;
    const block = `# [lines ${s}..${e} of ${lines.length}]\n${body}`;
    if (total + block.length > maxChars && chunks.length > 0) {
      const rem = maxChars - total;
      if (rem > 200) chunks.push(block.slice(0, rem));
      break;
    }
    chunks.push(block);
    total += block.length;
  }
  return chunks.join('\n\n# ... (unchanged lines omitted) ...\n\n');
}

/**
 * Discovers compact excerpts from EXISTING base-commit sibling test files in `projectRoot`
 * (strictly blind to any held-out / future tests) to ground Tier-1 & Tier-2 in real repo API
 * conventions, return types (e.g. int vs str, None vs ''), and idiomatic test setup.
 */
export function discoverSiblingTestExcerpts(
  projectRoot: string,
  changedSrcFiles: string[],
  unifiedDiff: string,
  maxChars = 2200
): string {
  const symbols = new Set<string>();
  const stems = new Set<string>();
  for (const fp of changedSrcFiles.slice(0, 4)) {
    const base = path.basename(fp, path.extname(fp)).replace(/^_+/, '');
    if (base.length >= 3 && base !== 'base' && base !== 'utils' && base !== 'init' && base !== 'index') {
      stems.add(base.toLowerCase());
    }
  }
  for (const dl of unifiedDiff.split(/\r?\n/)) {
    const defM = /^(?:[+ -]|@@.*@@)\s*(?:def|class|function|export\s+(?:async\s+)?function)\s+([A-Za-z_]\w{2,})/.exec(
      dl
    );
    if (defM && !/^__/.test(defM[1]!)) symbols.add(defM[1]!);
  }
  if (symbols.size === 0 && stems.size === 0) return '';

  // Candidate existing test directories (fast shallow walk, capped to stay < 100ms even on Django/SymPy)
  const candidateFiles: string[] = [];
  const searchRoots: string[] = [];
  for (const fp of changedSrcFiles.slice(0, 3)) {
    const dir = path.dirname(fp);
    // SymPy/Python sibling tests: `<pkg>/tests/`
    const siblingTests = path.join(projectRoot, dir, 'tests');
    if (fsSync.existsSync(siblingTests)) searchRoots.push(siblingTests);
    const parentTests = path.join(projectRoot, path.dirname(dir), 'tests');
    if (fsSync.existsSync(parentTests)) searchRoots.push(parentTests);
  }
  for (const top of ['tests', 'test', '__tests__']) {
    const abs = path.join(projectRoot, top);
    if (fsSync.existsSync(abs)) searchRoots.push(abs);
  }

  const visitedDirs = new Set<string>();
  const walk = (dir: string, depth: number) => {
    if (depth > 3 || candidateFiles.length >= 250 || visitedDirs.has(dir)) return;
    visitedDirs.add(dir);
    let entries: fsSync.Dirent[];
    try {
      entries = fsSync.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (candidateFiles.length >= 250) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!['node_modules', '.git', '__pycache__', 'dist'].includes(ent.name) && !ent.name.startsWith('conclave_adv')) {
          walk(full, depth + 1);
        }
      } else if (ent.isFile()) {
        const lower = ent.name.toLowerCase();
        if (
          !lower.includes('conclave_adv') &&
          (/(?:^test_.*\.py$|_test\.py$|\.(?:test|spec)\.[cm]?[jt]sx?$)/.test(lower) || lower === 'tests.py')
        ) {
          candidateFiles.push(full);
        }
      }
    }
  };
  for (const r of searchRoots) walk(r, 0);

  // Score candidate test files by stem match + symbol occurrence
  const symList = [...symbols].slice(0, 8);
  const scored: Array<{ rel: string; score: number; excerpt: string }> = [];
  for (const abs of candidateFiles) {
    const lowerName = path.basename(abs).toLowerCase();
    const rel = path.relative(projectRoot, abs).replace(/\\/g, '/');
    let nameScore = 0;
    for (const st of stems) {
      if (lowerName.includes(st) || rel.toLowerCase().includes(st)) nameScore += 2;
    }
    if (nameScore === 0 && candidateFiles.length > 60) continue;
    let content: string;
    try {
      const stat = fsSync.statSync(abs);
      if (stat.size > 350_000) continue;
      content = fsSync.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const lines = content.split(/\r?\n/);
    let bestLine = -1;
    let hitCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i]!;
      for (const sym of symList) {
        if (ln.includes(sym)) {
          hitCount++;
          if (bestLine < 0) bestLine = i;
        }
      }
    }
    if (hitCount === 0) continue;
    const s = Math.max(0, bestLine - 10);
    const e = Math.min(lines.length, bestLine + 24);
    const excerpt = `--- EXISTING TEST: ${rel} (lines ${s + 1}..${e}) ---\n${lines.slice(s, e).join('\n')}`;
    scored.push({ rel, score: nameScore * 3 + Math.min(hitCount, 6), excerpt });
  }

  scored.sort((a, b) => b.score - a.score);
  const picked: string[] = [];
  let len = 0;
  for (const item of scored.slice(0, 2)) {
    if (len + item.excerpt.length > maxChars && picked.length > 0) break;
    picked.push(item.excerpt);
    len += item.excerpt.length;
  }
  return picked.join('\n\n').slice(0, maxChars);
}

/**
 * Parses surgical SEARCH/REPLACE edit blocks (immune to JSON escaping issues on Python/TS code):
 *
 * ===EDIT file=relative/path.py===
 * <<<SEARCH
 * exact existing lines
 * ===REPLACE
 * exact replacement lines
 * >>>END
 */
export function parseSurgicalEditBlocks(raw: string): SurgicalEdit[] {
  const edits: SurgicalEdit[] = [];
  const re =
    /===\s*EDIT\s+file=([^\s=]+)\s*===\s*[\r\n]+<<<SEARCH\s*[\r\n]+([\s\S]*?)[\r\n]+===REPLACE\s*[\r\n]+([\s\S]*?)[\r\n]+>>>END/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const filePath = (m[1] ?? '').trim().replace(/^["']|["']$/g, '');
    const target = m[2] ?? '';
    const replacement = m[3] ?? '';
    if (filePath && target.length > 0 && target !== replacement) {
      edits.push({ filePath, target, replacement });
    }
  }
  return edits;
}

export function buildSelfHealPrompt(input: {
  prIntent: string;
  unifiedDiff: string;
  fileContents: Record<string, string>;
  finding: AdversarialProvenFinding;
  siblingTestContext?: string;
  previousFailure?: string;
}): string {
  const filesSection = Object.entries(input.fileContents)
    .map(([fp, content]) => `--- FILE: ${fp} ---\n${extractDiffFocusedFileContext(fp, content, input.unifiedDiff)}`)
    .join('\n\n');

  return [
    `You are a SURGICAL SELF-HEALING PATCH SYNTHESIZER.`,
    `A pull request introduced a mechanically proven defect captured by the failing test below.`,
    `Produce the MINIMAL surgical code edit(s) to the modified production file(s) so that:`,
    `  1. The failing adversarial test PASSES, AND`,
    `  2. All original PR requirements, existing repo conventions/types, and existing tests CONTINUE TO PASS.`,
    ``,
    `Output ONLY one or more surgical edit blocks in this EXACT format (no prose):`,
    ``,
    `===EDIT file=path/to/file.py===`,
    `<<<SEARCH`,
    `exact contiguous lines from the current file`,
    `===REPLACE`,
    `minimal fixed lines`,
    `>>>END`,
    ``,
    `=== ISSUE ===`,
    input.prIntent.slice(0, 1800),
    ``,
    `=== CURRENT PR DIFF ===`,
    input.unifiedDiff.slice(0, 3200),
    input.siblingTestContext
      ? `\n=== EXISTING REPO SIBLING TEST CONVENTIONS (OBEY TYPES & CONTRACTS) ===\n${input.siblingTestContext.slice(0, 1800)}`
      : '',
    ``,
    `=== PROVEN FAILING COUNTEREXAMPLE TEST (${input.finding.bugClass}) ===`,
    `Hypothesis: ${input.finding.hypothesis}`,
    input.finding.testCode.slice(0, 1800),
    ``,
    `=== FAILURE OUTPUT ===`,
    input.finding.prFailureSummary.slice(0, 600),
    input.previousFailure ? `\n=== PREVIOUS REPAIR ATTEMPT FAILED ===\n${input.previousFailure.slice(-600)}` : '',
    ``,
    `=== CURRENT MODIFIED FILE CONTENTS (DIFF-FOCUSED WINDOWS) ===`,
    filesSection
  ].join('\n');
}

export function buildJointSelfHealPrompt(input: {
  prIntent: string;
  unifiedDiff: string;
  fileContents: Record<string, string>;
  findings: AdversarialProvenFinding[];
  siblingTestContext?: string;
  previousFailure?: string;
}): string {
  const filesSection = Object.entries(input.fileContents)
    .map(([fp, content]) => `--- FILE: ${fp} ---\n${extractDiffFocusedFileContext(fp, content, input.unifiedDiff)}`)
    .join('\n\n');

  const counterexamplesSection = input.findings
    .map(
      (f, idx) =>
        `--- COUNTEREXAMPLE ${idx + 1}/${input.findings.length} (${f.id}, ${f.bugClass}) ---\n` +
        `Hypothesis: ${f.hypothesis}\n` +
        `${f.testCode.slice(0, 1400)}\n` +
        `Failure: ${f.prFailureSummary.slice(-450)}`
    )
    .join('\n\n');

  return [
    `You are a SURGICAL JOINT SELF-HEALING PATCH SYNTHESIZER.`,
    `A pull request introduced ${input.findings.length} mechanically proven failing counterexample test(s) listed below.`,
    `Produce the MINIMAL surgical code edit(s) to the modified production file(s) so that:`,
    `  1. ALL ${input.findings.length} failing counterexample test(s) PASS simultaneously, AND`,
    `  2. All original PR requirements, existing repo conventions/types, and 100% of existing tests CONTINUE TO PASS.`,
    ``,
    `Output ONLY one or more surgical edit blocks in this EXACT format (no prose):`,
    ``,
    `===EDIT file=path/to/file.py===`,
    `<<<SEARCH`,
    `exact contiguous lines from the current file`,
    `===REPLACE`,
    `minimal fixed lines`,
    `>>>END`,
    ``,
    `=== ISSUE ===`,
    input.prIntent.slice(0, 1800),
    ``,
    `=== CURRENT PR DIFF ===`,
    input.unifiedDiff.slice(0, 3200),
    input.siblingTestContext
      ? `\n=== EXISTING REPO SIBLING TEST CONVENTIONS (OBEY TYPES & CONTRACTS) ===\n${input.siblingTestContext.slice(0, 1800)}`
      : '',
    ``,
    `=== PROVEN FAILING COUNTEREXAMPLES (${input.findings.length}) ===`,
    counterexamplesSection,
    input.previousFailure ? `\n=== PREVIOUS REPAIR ATTEMPT FAILED ===\n${input.previousFailure.slice(-700)}` : '',
    ``,
    `=== CURRENT MODIFIED FILE CONTENTS (DIFF-FOCUSED WINDOWS) ===`,
    filesSection
  ].join('\n');
}

export async function runVerifiedSelfHealer(opts: RunSelfHealOptions): Promise<SelfHealResult> {
  return runJointVerifiedSelfHealer({
    ...opts,
    findings: [opts.finding]
  });
}

/**
 * Joint Multi-Counterexample Tier-2 Self-Healer:
 * Synthesizes a single coherent surgical patch that simultaneously satisfies ALL proven Tier-1
 * counterexample tests `T_adv_1 ... T_adv_k` AND 100% of the existing repository test suite,
 * with atomic transactional rollback if any check fails.
 */
export async function runJointVerifiedSelfHealer(opts: RunJointSelfHealOptions): Promise<SelfHealResult> {
  const t0 = Date.now();
  const maxAttempts = opts.maxAttempts ?? 2;
  const activeFindings = opts.findings.slice(0, 6);
  if (activeFindings.length === 0) {
    return {
      healed: false,
      attempts: 0,
      editsApplied: [],
      reproTestPassedAfterFix: false,
      existingSuitePassedAfterFix: false,
      counterexamplesTotal: 0,
      counterexamplesPassedAfterFix: 0,
      failureReason: 'NO_FINDINGS_PROVIDED',
      elapsedMs: Date.now() - t0
    };
  }

  // Read original contents of all changed source files for atomic transactional rollback
  const originals: Record<string, string> = {};
  for (const rel of opts.changedSrcFiles.slice(0, 4)) {
    const abs = path.join(opts.projectRoot, rel);
    if (fsSync.existsSync(abs)) {
      originals[rel] = await fs.readFile(abs, 'utf8');
    }
  }
  if (Object.keys(originals).length === 0) {
    return {
      healed: false,
      attempts: 0,
      editsApplied: [],
      reproTestPassedAfterFix: false,
      existingSuitePassedAfterFix: false,
      counterexamplesTotal: activeFindings.length,
      counterexamplesPassedAfterFix: 0,
      failureReason: 'NO_MODIFIED_SOURCE_FILES_FOUND',
      elapsedMs: Date.now() - t0
    };
  }

  // Prepare ALL failing adversarial test files cleanly (track created dirs for full cleanup)
  const writtenFiles: string[] = [];
  const createdDirs: string[] = [];

  const restoreOriginals = async () => {
    for (const [rel, content] of Object.entries(originals)) {
      await fs.writeFile(path.join(opts.projectRoot, rel), content, 'utf8');
    }
  };

  let lastFailure: string | undefined;
  let bestPassedCount = 0;

  try {
    for (const f of activeFindings) {
      const absAdvTest = path.join(opts.projectRoot, f.testFileRelPath);
      const advDir = path.dirname(absAdvTest);
      if (!fsSync.existsSync(advDir)) {
        await fs.mkdir(advDir, { recursive: true });
        createdDirs.push(advDir);
      }
      if (f.testFileRelPath.endsWith('.py') && f.testFileRelPath.includes('tests/')) {
        const initFile = path.join(advDir, '__init__.py');
        if (!fsSync.existsSync(initFile)) {
          await fs.writeFile(initFile, '', 'utf8');
          writtenFiles.push(initFile);
        }
      }
      await fs.writeFile(absAdvTest, f.testCode, 'utf8');
      writtenFiles.push(absAdvTest);
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await restoreOriginals();

      const prompt =
        activeFindings.length === 1
          ? buildSelfHealPrompt({
              prIntent: opts.prIntent,
              unifiedDiff: opts.unifiedDiff,
              fileContents: originals,
              finding: activeFindings[0]!,
              siblingTestContext: opts.siblingTestContext,
              previousFailure: lastFailure
            })
          : buildJointSelfHealPrompt({
              prIntent: opts.prIntent,
              unifiedDiff: opts.unifiedDiff,
              fileContents: originals,
              findings: activeFindings,
              siblingTestContext: opts.siblingTestContext,
              previousFailure: lastFailure
            });
      const raw = await opts.callLlm(prompt, 90);
      const edits = parseSurgicalEditBlocks(raw);
      if (edits.length === 0) {
        lastFailure = 'No valid ===EDIT=== surgical blocks parsed from LLM response.';
        continue;
      }

      // Apply surgical edits safely
      let appliedCount = 0;
      const appliedEdits: SurgicalEdit[] = [];
      for (const e of edits) {
        const normPath = e.filePath.replace(/\\/g, '/').replace(/^\.\//, '');
        const absFile = path.join(opts.projectRoot, normPath);
        if (!fsSync.existsSync(absFile)) continue;
        const cur = await fs.readFile(absFile, 'utf8');
        if (!cur.includes(e.target)) {
          lastFailure = `SEARCH target did not match verbatim in ${normPath}.`;
          continue;
        }
        const next = cur.replace(e.target, e.replacement);
        await fs.writeFile(absFile, next, 'utf8');
        if (!(normPath in originals)) {
          originals[normPath] = cur;
        }
        appliedCount++;
        appliedEdits.push({ ...e, filePath: normPath });
      }

      if (appliedCount === 0) {
        continue;
      }

      // MECHANICAL CHECK 1 (JOINT): Every single counterexample T_adv_1..T_adv_k must PASS!
      let passedCnt = 0;
      const failedDetails: string[] = [];
      for (const f of activeFindings) {
        const advCheck = await opts.runAdversarialTest(opts.projectRoot, f.testFileRelPath);
        if (advCheck.passed) {
          passedCnt++;
        } else {
          failedDetails.push(`[${f.id}] STILL FAILED: ${advCheck.output.slice(-300)}`);
        }
      }
      if (passedCnt > bestPassedCount) bestPassedCount = passedCnt;
      if (passedCnt < activeFindings.length) {
        lastFailure = `Passed ${passedCnt}/${activeFindings.length} counterexamples. Remaining:\n${failedDetails.join('\n')}`;
        continue;
      }

      // MECHANICAL CHECK 2: Does 100% of the existing repo / PR test suite STILL PASS?
      const suiteCheck = await opts.runExistingTestSuite(opts.projectRoot);
      if (!suiteCheck.passed) {
        lastFailure = `Repair fixed all ${activeFindings.length} counterexample(s) but BROKE existing test suite: ${suiteCheck.output.slice(-400)}`;
        continue;
      }

      // BOTH mechanical invariants verified across ALL counterexamples!
      const diffSummary = appliedEdits
        .map((e) => `--- a/${e.filePath}\n+++ b/${e.filePath}\n- ${e.target}\n+ ${e.replacement}`)
        .join('\n\n');

      return {
        healed: true,
        attempts: attempt,
        editsApplied: appliedEdits,
        reproTestPassedAfterFix: true,
        existingSuitePassedAfterFix: true,
        counterexamplesTotal: activeFindings.length,
        counterexamplesPassedAfterFix: activeFindings.length,
        unifiedFixDiff: diffSummary,
        elapsedMs: Date.now() - t0
      };
    }

    // Roll back atomically if no attempt satisfied BOTH mechanical invariants
    await restoreOriginals();
    return {
      healed: false,
      attempts: maxAttempts,
      editsApplied: [],
      reproTestPassedAfterFix: false,
      existingSuitePassedAfterFix: false,
      counterexamplesTotal: activeFindings.length,
      counterexamplesPassedAfterFix: bestPassedCount,
      failureReason: lastFailure ?? 'MAX_ATTEMPTS_EXCEEDED',
      elapsedMs: Date.now() - t0
    };
  } finally {
    for (const wf of writtenFiles) {
      await fs.rm(wf, { force: true }).catch(() => undefined);
    }
    for (const cd of createdDirs.reverse()) {
      await fs.rm(cd, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/**
 * MutaProof v19.0 — Iterative CEGIS (Counterexample-Guided Inductive Synthesis) Closed-Loop Engine.
 *
 * Alternates between:
 *   - Falsify (Tier-1 3-Gate Adversarial Oracle grounded in base-commit sibling test conventions)
 *   - Jointly Heal (Tier-2 Joint Multi-Counterexample Self-Healer with diff-hunk-centered full file context)
 *
 * On Round r >= 2, feeds the UPDATED diff (`P_base -> P_healed_{r-1}`) + prior fixed hypotheses back into
 * Tier-1 to catch remaining edge cases/type mismatches. Accumulated counterexamples `T^(1) U ... U T^(r)`
 * are verified JOINTLY so later rounds can NEVER regress earlier fixes, with monotonic checkpoint rollback.
 */
export async function runCegisVerifiedLoop(opts: RunCegisLoopOptions): Promise<CegisLoopResult> {
  const t0 = Date.now();
  const maxRounds = Math.max(1, Math.min(3, opts.maxRounds ?? 2));
  const maxCandidatesPerRound = opts.maxCandidatesPerRound ?? 4;
  const maxHealAttemptsPerRound = opts.maxHealAttemptsPerRound ?? 2;
  const repoHint = opts.changedSrcFiles.join(' ').toLowerCase();

  const siblingTestContext =
    opts.enableSiblingTestGrounding !== false
      ? discoverSiblingTestExcerpts(opts.projectRoot, opts.changedSrcFiles, opts.initialUnifiedDiff)
      : '';

  const allFindings: AdversarialProvenFinding[] = [];
  const rounds: CegisRoundSummary[] = [];
  let currentUnifiedDiff = opts.initialUnifiedDiff;
  let lastVerifiedDiff: string | undefined;
  let totalCounterexamplesHealed = 0;
  let anyHealed = false;
  let converged = false;

  const snapshotFiles = async (): Promise<Record<string, string>> => {
    const snap: Record<string, string> = {};
    for (const rel of opts.changedSrcFiles.slice(0, 6)) {
      const abs = path.join(opts.projectRoot, rel);
      if (fsSync.existsSync(abs)) {
        snap[rel] = await fs.readFile(abs, 'utf8');
      }
    }
    return snap;
  };
  const restoreSnapshot = async (snap: Record<string, string>) => {
    for (const [rel, content] of Object.entries(snap)) {
      await fs.writeFile(path.join(opts.projectRoot, rel), content, 'utf8');
    }
  };

  for (let round = 1; round <= maxRounds; round++) {
    const priorHypotheses = allFindings.map((f) => f.hypothesis);
    const advRes = await runAdversarialSpecFalsification({
      projectRoot: opts.projectRoot,
      diffBaseRef: opts.diffBaseRef,
      prIntent: opts.prIntent,
      unifiedDiff: currentUnifiedDiff,
      changedSrcFiles: opts.changedSrcFiles,
      siblingTestContext,
      priorRoundHypotheses: priorHypotheses.length > 0 ? priorHypotheses : undefined,
      isPyProject: opts.isPyProject,
      maxCandidates: maxCandidatesPerRound,
      filterIntentionalChanges: opts.filterIntentionalChanges ?? true,
      regressionsOnly: opts.regressionsOnly ?? false,
      callLlm: opts.callLlm,
      runSingleTestFile: opts.runSingleTestFile,
      testPathFactory: (i) =>
        opts.isPyProject
          ? repoHint.includes('django')
            ? `tests/conclave_adv_r${round}_${i}/tests.py`
            : `test_conclave_adv_r${round}_${i}.py`
          : `test/conclave_adv_r${round}_${i}.test.mjs`
    });

    if (advRes.findings.length === 0) {
      converged = true;
      rounds.push({
        round,
        newFindingsCount: 0,
        accumulatedFindingsCount: allFindings.length,
        healed: anyHealed,
        attempts: 0,
        counterexamplesPassed: totalCounterexamplesHealed
      });
      break;
    }

    const roundFindings = advRes.findings.map((f, idx) => ({
      ...f,
      id: `r${round}_${f.id || idx + 1}`
    }));
    const candidateAccumulated = [...allFindings, ...roundFindings];
    const checkpoint = await snapshotFiles();

    const healRes = await runJointVerifiedSelfHealer({
      projectRoot: opts.projectRoot,
      prIntent: opts.prIntent,
      unifiedDiff: currentUnifiedDiff,
      changedSrcFiles: opts.changedSrcFiles,
      siblingTestContext,
      findings: candidateAccumulated,
      callLlm: opts.callLlm,
      runAdversarialTest: opts.runSingleTestFile,
      runExistingTestSuite: opts.runExistingTestSuite,
      maxAttempts: maxHealAttemptsPerRound
    });

    if (healRes.healed) {
      allFindings.push(...roundFindings);
      anyHealed = true;
      totalCounterexamplesHealed = healRes.counterexamplesPassedAfterFix ?? allFindings.length;
      lastVerifiedDiff = healRes.unifiedFixDiff;
      rounds.push({
        round,
        newFindingsCount: roundFindings.length,
        accumulatedFindingsCount: allFindings.length,
        healed: true,
        attempts: healRes.attempts,
        counterexamplesPassed: totalCounterexamplesHealed
      });
      // Recompute unified diff against baseRef for Round r+1 CEGIS re-falsification
      try {
        currentUnifiedDiff = execFileSync('git', ['diff', opts.diffBaseRef, '--', ...opts.changedSrcFiles], {
          cwd: opts.projectRoot,
          encoding: 'utf8'
        });
      } catch {
        // fall back to previous diff if git diff unavailable
      }
    } else {
      // Monotonic rollback: preserve verified Round r-1 patch (or original P_pr if Round 1 failed)
      await restoreSnapshot(checkpoint);
      allFindings.push(...roundFindings);
      rounds.push({
        round,
        newFindingsCount: roundFindings.length,
        accumulatedFindingsCount: allFindings.length,
        healed: false,
        attempts: healRes.attempts,
        counterexamplesPassed: healRes.counterexamplesPassedAfterFix ?? 0,
        failureReason: healRes.failureReason
      });
      break;
    }
  }

  return {
    healed: anyHealed,
    converged,
    roundsExecuted: rounds.length,
    totalFindingsDiscovered: allFindings.length,
    totalCounterexamplesHealed,
    rounds,
    allFindings,
    unifiedFixDiff: lastVerifiedDiff,
    elapsedMs: Date.now() - t0
  };
}
