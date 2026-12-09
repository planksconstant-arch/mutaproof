/**
 * Live End-to-End Open-Source ACH Proof (`bench/run-ach-live-llm-proof.ts`):
 *
 * Proves all 3 core pillars working LIVE together on real public OSS repositories
 * (`pallets/click` 2026 commits `f58ca3e8` & `93ba0075` + live `pallets/itsdangerous` main):
 *   1. LIVE LLM ACH semantic fault injection (`agy` `gemini-4-hydrogen-low`) generating
 *      custom domain-specific faults where pure syntactic AST generates 0/0 mutants.
 *   2. LIVE Auto-Verified 1-Click Regression Test Synthesis — Conclave mechanically executes
 *      every LLM-proposed pytest test against original code (PASS) AND mutated code (FAIL).
 *   3. LIVE Ed25519-signed `in-toto` Statement v1 attestation emission & offline verification.
 */

import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  createLocalAgyAchProposer,
  createLocalAgyEquivalenceJudge,
  discoverPythonToolchain,
  SemanticAchDiffMutator,
  verifyAchInTotoAttestation
} from '../packages/check-diff/dist/index.js';

function git(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  return { ok: r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

interface LiveProofRow {
  id: string;
  repo: string;
  targetFile: string;
  baselineTestsPassed: boolean;
  llmFaultsEvaluated: number;
  builtinBehavioralEvaluated: number;
  astFaultsEvaluated: number;
  invalidSyntaxDiscarded: number;
  equivalentFiltered: number;
  provenUncaughtFaults: number;
  verifiedRegressionTestsCount: number;
  inTotoSignatureValid: boolean;
  durationMs: number;
  sampleVerifiedTests: Array<{
    faultId: string;
    filePath: string;
    line: number;
    description: string;
    status: string;
    suggestedTestCode?: string;
  }>;
}

async function runCase(cfg: {
  id: string;
  repo: string;
  cacheDir: string;
  commitSha?: string;
  parentSha?: string;
  srcFile: string;
  testFile: string;
  prIntent: string;
  pyBin: string;
}): Promise<{ row: LiveProofRow; markdown: string }> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `conclave-live-ach-${cfg.id}-`));
  const ach = new SemanticAchDiffMutator();
  const proposer = createLocalAgyAchProposer('gemini-4-hydrogen-low', 120_000);
  const judge = createLocalAgyEquivalenceJudge('gemini-4-hydrogen-low', 60_000);

  try {
    const ws = path.join(tmp, 'repo');
    if (cfg.commitSha && cfg.parentSha) {
      if (!git(tmp, ['clone', '--no-hardlinks', cfg.cacheDir, 'repo']).ok) {
        throw new Error(`Clone failed from ${cfg.cacheDir}`);
      }
      git(ws, ['reset', '--hard', cfg.parentSha]);
      git(ws, ['checkout', cfg.commitSha, '--', cfg.srcFile]);
    } else {
      await fs.cp(cfg.cacheDir, ws, { recursive: true });
    }

    const testArgs = [
      '-c',
      `import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", ${JSON.stringify(cfg.testFile)}]))`
    ];

    console.log(`[live-ach] Running ${cfg.id} (${cfg.repo} :: ${cfg.srcFile})...`);
    const report = await ach.runHybridDiffCheck({
      projectRoot: ws,
      diffBaseRef: cfg.parentSha ?? 'HEAD',
      targetFiles: [cfg.srcFile],
      prIntent: cfg.prIntent,
      testBinary: cfg.pyBin,
      testArgs,
      includeSyntacticAst: true,
      includeBuiltinSemantic: true,
      maxSemanticFaults: 4,
      maxAstMutants: 8,
      concurrency: 2,
      advisory: true,
      verifySuggestedTests: true,
      emitInTotoAttestation: true,
      attestationOptions: {
        privateKeyPem: crypto
          .generateKeyPairSync('ed25519')
          .privateKey.export({ type: 'pkcs8', format: 'pem' })
          .toString(),
        ciProvider: 'bench-harness'
      },
      llmProposer: proposer,
      equivalenceJudge: judge
    });

    const sigValid = report.inTotoAttestation
      ? verifyAchInTotoAttestation(report.inTotoAttestation).valid
      : false;

    const sampleVerifiedTests = report.provenUncaughtFaults
      .filter((f) => f.suggestedTestVerified)
      .slice(0, 3)
      .map((f) => ({
        faultId: f.id,
        filePath: f.filePath,
        line: f.line,
        description: f.description,
        status: f.suggestedTestVerificationStatus ?? 'UNKNOWN',
        suggestedTestCode: f.suggestedTestCode
      }));

    const row: LiveProofRow = {
      id: cfg.id,
      repo: cfg.repo,
      targetFile: cfg.srcFile,
      baselineTestsPassed: report.baselineTestsPassed,
      llmFaultsEvaluated: report.breakdownBySource.llmAch.evaluated,
      builtinBehavioralEvaluated: report.breakdownBySource.builtinSemantic.evaluated,
      astFaultsEvaluated: report.breakdownBySource.syntacticAst.evaluated,
      invalidSyntaxDiscarded: report.invalidSyntaxDiscardedCount,
      equivalentFiltered: report.equivalentFilteredCount,
      provenUncaughtFaults: report.provenUncaughtFaults.length,
      verifiedRegressionTestsCount: report.verifiedRegressionTestsCount,
      inTotoSignatureValid: sigValid,
      durationMs: report.totalDurationMs,
      sampleVerifiedTests
    };

    console.log(`[live-ach] DONE ${cfg.id}:`, {
      llmFaults: row.llmFaultsEvaluated,
      behavioral: row.builtinBehavioralEvaluated,
      ast: row.astFaultsEvaluated,
      provenGaps: row.provenUncaughtFaults,
      verifiedTests: row.verifiedRegressionTestsCount,
      equivFiltered: row.equivalentFiltered,
      invalidSyntax: row.invalidSyntaxDiscarded,
      inTotoValid: row.inTotoSignatureValid,
      sec: Number((row.durationMs / 1000).toFixed(1))
    });

    return { row, markdown: report.markdownComment };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const py = discoverPythonToolchain();
  const pyBin = py.pytestPythonBin ?? py.pythonBin;
  if (!pyBin) throw new Error('Python + pytest required');

  const clickCache = path.join(os.tmpdir(), 'conclave-oss-bugbench-repos', 'pallets__click');
  const itsdCache = path.join(os.tmpdir(), 'conclave-popular-oss', 'itsdangerous');

  const cases = [
    {
      id: 'click_f58ca3e8_live_llm',
      repo: 'pallets/click',
      cacheDir: clickCache,
      commitSha: 'f58ca3e81424a35626c8a475eb59ab95589008ce',
      parentSha: '420c8fb44eeadb537cae69d2fee3796e808558dd',
      srcFile: 'src/click/_utils.py',
      testFile: 'tests/test_utils/test_sentinel.py',
      prIntent: 'Fix copy, deepcopy, and pickle identity preservation of Sentinel members (`UNSET`).'
    },
    {
      id: 'click_93ba0075_live_llm',
      repo: 'pallets/click',
      cacheDir: clickCache,
      commitSha: '93ba0075f4881b858b61f89a753c7c10e330027e',
      parentSha: '240603f240a9ff179d834fede836060d897c6980',
      srcFile: 'src/click/termui.py',
      testFile: 'tests/test_termui.py',
      prIntent: 'Strip ANSI escape sequences from confirm() and prompt() when output stream does not support color.'
    },
    {
      id: 'itsdangerous_signer_live_llm',
      repo: 'pallets/itsdangerous',
      cacheDir: itsdCache,
      srcFile: 'src/itsdangerous/signer.py',
      testFile: 'tests/test_itsdangerous/test_signer.py',
      prIntent: 'Cryptographic HMAC signer: reject malformed base64 signatures and preserve salt/key derivation invariants.'
    }
  ];

  const rows: LiveProofRow[] = [];
  const markdowns: Array<{ id: string; md: string }> = [];

  for (const c of cases) {
    const { row, markdown } = await runCase({ ...c, pyBin });
    rows.push(row);
    markdowns.push({ id: c.id, md: markdown });
  }

  const totalLlm = rows.reduce((s, r) => s + r.llmFaultsEvaluated, 0);
  const totalProven = rows.reduce((s, r) => s + r.provenUncaughtFaults, 0);
  const totalVerifiedTests = rows.reduce((s, r) => s + r.verifiedRegressionTestsCount, 0);

  const outJson = {
    benchmark: 'conclave-ach-live-llm-and-verified-tests',
    executedAt: new Date().toISOString(),
    model: 'agy:gemini-4-hydrogen-low',
    totalDurationMs: Number((performance.now() - t0).toFixed(1)),
    totals: {
      cases: rows.length,
      llmSemanticFaultsEvaluated: totalLlm,
      provenUncaughtFaults: totalProven,
      autoVerifiedRegressionTests: totalVerifiedTests,
      allInTotoAttestationsValid: rows.every((r) => r.inTotoSignatureValid)
    },
    cases: rows
  };

  await fs.writeFile(
    path.resolve('bench/ach-live-llm-proof-results.json'),
    JSON.stringify(outJson, null, 2) + '\n',
    'utf8'
  );

  const reportMd = [
    '# Live End-to-End Open-Source ACH Proof: LLM Semantic Faults + Auto-Verified Regression Tests + `in-toto` v1',
    '',
    `- **Model:** \`agy:gemini-4-hydrogen-low\` (live LLM ACH fault proposer + live LLM equivalence judge, zero mocks)`,
    `- **Totals across ${rows.length} real OSS repos:** **${totalLlm}** live LLM semantic faults evaluated · **${totalProven}** proven uncaught faults · **${totalVerifiedTests}** mechanically auto-verified 1-click regression tests (PASS on PR, FAIL on injected bug) · **${rows.filter((r) => r.inTotoSignatureValid).length}/${rows.length}** Ed25519 \`in-toto\` v1 attestations verified offline.`,
    '',
    '| Case | Repo | Live LLM Faults | Behavioral + AST | Proven Gaps | **Auto-Verified Tests** | Equiv Filtered | `in-toto` v1 | Time |',
    '| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
    ...rows.map(
      (r) =>
        `| \`${r.id}\` | \`${r.repo}\` | **${r.llmFaultsEvaluated}** | ${r.builtinBehavioralEvaluated}+${r.astFaultsEvaluated} | **${r.provenUncaughtFaults}** | **${r.verifiedRegressionTestsCount}** | ${r.equivalentFiltered} | ${r.inTotoSignatureValid ? 'VALID' : 'FAIL'} | ${(r.durationMs / 1000).toFixed(1)}s |`
    ),
    '',
    '---',
    '',
    '## Sample Rendered PR Comments (With Verified 1-Click Regression Tests)',
    '',
    ...markdowns.flatMap((m) => [`### \`${m.id}\``, '', m.md, ''])
  ].join('\n');

  await fs.writeFile(path.resolve('bench/ACH_LIVE_LLM_PROOF_REPORT.md'), reportMd, 'utf8');
  console.log('\n=== LIVE LLM ACH + VERIFIED TESTS SUMMARY ===');
  console.log(JSON.stringify(outJson.totals, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
