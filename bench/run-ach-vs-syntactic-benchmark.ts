/**
 * Head-to-Head Real-World Benchmark:
 *   Pure Syntactic AST Mutation (Stryker/mutmut-style token flips, cold subprocess)
 *     vs.
 *   Conclave Open-Source ACH Hybrid v2 (Warm Python/Vitest Runners + 10 Behavioral Fault Classes
 *     + Diff AST + Equivalence Filter + Optional Live LLM ACH)
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  createLocalAgyAchProposer,
  discoverPythonToolchain,
  SemanticAchDiffMutator
} from '../packages/check-diff/dist/index.js';

interface ComparisonCase {
  id: string;
  repo: string;
  scenario: string;
  pureAstMutantsEvaluated: number;
  pureAstProvenCatches: number;
  pureAstDurationMs: number;
  achHybridValidFaults: number;
  achHybridLlmFaults: number;
  achHybridBuiltinSemanticFaults: number;
  achHybridProvenCatches: number;
  achHybridEquivalentFiltered: number;
  achHybridInvalidSyntaxDiscarded: number;
  achHybridDurationMs: number;
  speedupVsPureAst: string;
  advantageSummary: string;
}

function git(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function fmtSpeedup(astMs: number, achMs: number): string {
  if (achMs <= 0) return '1.00x';
  return `${(astMs / achMs).toFixed(2)}x`;
}

async function runClickCommitCase(
  achEngine: SemanticAchDiffMutator,
  pyBin: string,
  cfg: {
    id: string;
    scenario: string;
    commitSha: string;
    parentSha: string;
    srcFile: string;
    testFile: string;
    prIntent?: string;
    useLiveLlm?: boolean;
  }
): Promise<ComparisonCase> {
  const clickCache = path.join(os.tmpdir(), 'conclave-oss-bugbench-repos', 'pallets__click');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `conclave-ach-${cfg.id}-`));
  try {
    const ws = path.join(tmp, 'repo');
    if (!git(tmp, ['clone', '--no-hardlinks', clickCache, 'repo']).ok) {
      throw new Error(`Could not clone local click cache from ${clickCache}`);
    }
    git(ws, ['reset', '--hard', cfg.parentSha]);
    git(ws, ['checkout', cfg.commitSha, '--', cfg.srcFile]);

    const testArgs = [
      '-c',
      `import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", ${JSON.stringify(cfg.testFile)}]))`
    ];

    const astReport = await achEngine.runHybridDiffCheck({
      projectRoot: ws,
      diffBaseRef: cfg.parentSha,
      targetFiles: [cfg.srcFile],
      testBinary: pyBin,
      testArgs,
      includeSyntacticAst: true,
      includeBuiltinSemantic: false,
      detectLatentBugs: false,
      warmPythonRunner: false,
      failFastMutantTests: false,
      maxAstMutants: 12,
      advisory: true
    });

    const achReport = await achEngine.runHybridDiffCheck({
      projectRoot: ws,
      diffBaseRef: cfg.parentSha,
      targetFiles: [cfg.srcFile],
      prIntent: cfg.prIntent,
      testBinary: pyBin,
      testArgs,
      includeSyntacticAst: true,
      includeBuiltinSemantic: true,
      maxSemanticFaults: 6,
      maxAstMutants: 12,
      advisory: true,
      llmProposer: cfg.useLiveLlm ? createLocalAgyAchProposer('gemini-4-hydrogen-low', 90_000) : undefined
    });

    return {
      id: cfg.id,
      repo: 'pallets/click',
      scenario: cfg.scenario,
      pureAstMutantsEvaluated: astReport.validFaultsEvaluated,
      pureAstProvenCatches: astReport.provenUncaughtFaults.length,
      pureAstDurationMs: astReport.totalDurationMs,
      achHybridValidFaults: achReport.validFaultsEvaluated,
      achHybridLlmFaults: achReport.breakdownBySource.llmAch.evaluated,
      achHybridBuiltinSemanticFaults: achReport.breakdownBySource.builtinSemantic.evaluated,
      achHybridProvenCatches: achReport.provenUncaughtFaults.length,
      achHybridEquivalentFiltered: achReport.equivalentFilteredCount,
      achHybridInvalidSyntaxDiscarded: achReport.invalidSyntaxDiscardedCount,
      achHybridDurationMs: achReport.totalDurationMs,
      speedupVsPureAst: fmtSpeedup(astReport.totalDurationMs, achReport.totalDurationMs),
      advantageSummary:
        astReport.validFaultsEvaluated === 0 && achReport.provenUncaughtFaults.length > 0
          ? `Pure AST 100% blind (0/0); ACH v2 caught ${achReport.provenUncaughtFaults.length} proven uncaught faults`
          : `ACH v2 evaluated ${achReport.validFaultsEvaluated} valid faults, catching ${achReport.provenUncaughtFaults.length} proven gaps vs ${astReport.provenUncaughtFaults.length} pure AST`
    };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const py = discoverPythonToolchain();
  const pyBin = py.pytestPythonBin ?? py.pythonBin;
  if (!pyBin) throw new Error('Python + pytest toolchain required.');

  const achEngine = new SemanticAchDiffMutator();
  const results: ComparisonCase[] = [];

  results.push(
    await runClickCommitCase(achEngine, pyBin, {
      id: 'click_f58ca3e8_sentinel',
      scenario: 'Operator-free __copy__/__deepcopy__/__reduce_ex__ PR with missing copy/pickle tests',
      commitSha: 'f58ca3e81424a35626c8a475eb59ab95589008ce',
      parentSha: '420c8fb44eeadb537cae69d2fee3796e808558dd',
      srcFile: 'src/click/_utils.py',
      testFile: 'tests/test_utils/test_sentinel.py'
    })
  );

  results.push(
    await runClickCommitCase(achEngine, pyBin, {
      id: 'click_93ba0075_ansi_strip_live_llm',
      scenario: 'Strip ANSI from confirm()/prompt() with missing tests (Live local agy LLM ACH enabled)',
      commitSha: '93ba0075f4881b858b61f89a753c7c10e330027e',
      parentSha: '240603f240a9ff179d834fede836060d897c6980',
      srcFile: 'src/click/termui.py',
      testFile: 'tests/test_termui.py',
      prIntent: 'Strip ANSI escape sequences from confirm() and prompt() when output stream does not support color',
      useLiveLlm: true
    })
  );

  results.push(
    await runClickCommitCase(achEngine, pyBin, {
      id: 'click_07c909f2_style_validation',
      scenario: 'Validate style() color arguments & explicit black color (missing validation tests)',
      commitSha: '07c909f23f0f83b5ca137c167b9a134d66201f67',
      parentSha: '7925a3410d7098c28cfca3b2baa6c852666bbd14',
      srcFile: 'src/click/termui.py',
      testFile: 'tests/test_utils/test_style.py'
    })
  );

  console.log(
    JSON.stringify(
      {
        benchmark: 'conclave-ach-hybrid-v2-vs-syntactic-ast',
        executedAt: new Date().toISOString(),
        totalDurationMs: Number((performance.now() - t0).toFixed(1)),
        results
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
