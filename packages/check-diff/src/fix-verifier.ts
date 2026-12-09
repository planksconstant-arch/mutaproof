/**
 * Mechanically Verified 1-Click Fix Synthesizer & Verifier (`fix-verifier.ts`).
 *
 * Unlike AI PR bots that post unverified code suggestions, Conclave NEVER emits a `VERIFIED_FIX`
 * unless it has mechanically executed ALL THREE checks in an isolated mirror:
 *   1. Repro FAILS on unmodified PR code (proving the bug exists)
 *   2. Apply minimal patch -> Repro PASSES (proving the patch resolves the bug)
 *   3. Run repository's real test suite -> PASSES 100% (proving ZERO regressions!)
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProvenProductionBug } from './bug-triage.js';
import { executeAndVerifyBugRepro } from './bug-triage.js';
import { runTestInDir } from './warm-runners.js';

export interface ProposedBugFix {
  filePath: string;
  originalSnippet: string;
  fixedSnippet: string;
  rationale: string;
}

export interface VerifiedBugFix extends ProposedBugFix {
  verdict: 'VERIFIED_FIX';
  reproFailedBeforeFix: true;
  reproPassedAfterFix: true;
  repoTestsPassedAfterFix: true;
  /** Ready-to-click GitHub Pull Request inline suggestion block */
  githubSuggestionBlock: string;
  durationMs: number;
}

export interface BugFixProposerInput {
  bug: ProvenProductionBug;
  fileContent: string;
  prIntent?: string;
  /** Compact cross-file imported contracts & call-sites so fixes never break distant callers */
  crossFileContext?: string;
}

export type BugFixProposer = (input: BugFixProposerInput) => Promise<ProposedBugFix | null>;

/**
 * Mechanically verifies a proposed bug fix inside an isolated worker directory.
 * Always restores the original file before returning.
 */
export async function verifyProposedBugFix(input: {
  workerDir: string;
  bug: ProvenProductionBug;
  proposedFix: ProposedBugFix;
  origContent: string;
  testBinary: string;
  testArgs: string[];
  pyBin?: string;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<VerifiedBugFix | null> {
  const { workerDir, bug, proposedFix, origContent } = input;
  let effectiveOrig = proposedFix.originalSnippet;
  let effectiveFixed = proposedFix.fixedSnippet;

  if (!origContent.includes(effectiveOrig) && origContent.includes('\r\n')) {
    const crlfOrig = effectiveOrig.replace(/\r?\n/g, '\r\n');
    if (origContent.includes(crlfOrig)) {
      effectiveOrig = crlfOrig;
      effectiveFixed = effectiveFixed.replace(/\r?\n/g, '\r\n');
    }
  }
  if (!origContent.includes(effectiveOrig) || effectiveOrig === effectiveFixed) {
    return null;
  }

  const patchedContent = origContent.replace(effectiveOrig, effectiveFixed);
  const targetAbs = path.resolve(workerDir, bug.filePath);
  const t0 = performance.now();

  try {
    // Step 1: Confirm bug repro fails on unmodified code
    await fs.writeFile(targetAbs, origContent, 'utf8');
    const before = await executeAndVerifyBugRepro({
      workerDir,
      candidate: bug,
      pyBin: input.pyBin,
      timeoutMs: input.timeoutMs,
      extraEnv: input.extraEnv
    });
    if (!before) return null;

    // Step 2: Apply proposed fix & confirm repro NOW PASSES (no longer triggers bug!)
    await fs.writeFile(targetAbs, patchedContent, 'utf8');
    const isPy = bug.reproLanguage === 'python';
    const scriptName = isPy ? '.conclave_fix_check.py' : '.conclave_fix_check.mts';
    const scriptAbs = path.join(workerDir, scriptName);
    const hasSrc = await fs
      .access(path.join(workerDir, 'src'))
      .then(() => true)
      .catch(() => false);
    const pyRoot = hasSrc ? 'src' : '.';
    const reproBin = isPy ? (input.pyBin ?? 'python') : process.execPath;
    const wrapped = isPy
      ? `import os, sys\nsys.path.insert(0, os.path.abspath(${JSON.stringify(pyRoot)}))\n${bug.reproCode}\n`
      : bug.reproCode;
    await fs.writeFile(scriptAbs, wrapped, 'utf8');
    let reproAfterOk = false;
    try {
      const afterRun = await runTestInDir(
        workerDir,
        reproBin,
        isPy ? [scriptName] : ['--experimental-strip-types', scriptName],
        input.timeoutMs,
        input.extraEnv
      );
      reproAfterOk = afterRun.passed;
    } finally {
      await fs.rm(scriptAbs, { force: true }).catch(() => undefined);
    }
    if (!reproAfterOk) return null;

    // Step 3: Run the repository's REAL test suite to prove ZERO regressions!
    const suiteRun = await runTestInDir(
      workerDir,
      input.testBinary,
      input.testArgs,
      input.timeoutMs * 2,
      input.extraEnv
    );
    if (!suiteRun.passed) return null;

    const cleanFixedLines = proposedFix.fixedSnippet.replace(/\r\n/g, '\n');
    return {
      ...proposedFix,
      verdict: 'VERIFIED_FIX',
      reproFailedBeforeFix: true,
      reproPassedAfterFix: true,
      repoTestsPassedAfterFix: true,
      githubSuggestionBlock: ['```suggestion', cleanFixedLines, '```'].join('\n'),
      durationMs: Number((performance.now() - t0).toFixed(1))
    };
  } finally {
    await fs.writeFile(targetAbs, origContent, 'utf8').catch(() => undefined);
  }
}
