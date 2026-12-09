import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverPythonToolchain, SemanticAchDiffMutator } from '../../packages/check-diff/dist/index.js';

const py = discoverPythonToolchain().pytestPythonBin;
if (!py) {
  throw new Error('Python + pytest toolchain not found.');
}

const mutator = new SemanticAchDiffMutator();

async function verifyPatch(cfg) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `conclave-verify-${cfg.name}-`));
  try {
    await fs.cp(cfg.srcRepo, tmp, { recursive: true });
    const applied = spawnSync('git', ['apply', '--ignore-whitespace', path.resolve(cfg.patchFile)], {
      cwd: tmp,
      encoding: 'utf8'
    });
    if (applied.status !== 0) {
      throw new Error(`${cfg.name} git apply failed: ${applied.stderr}`);
    }
    const report = await mutator.runHybridDiffCheck({
      projectRoot: tmp,
      targetFiles: [cfg.targetFile],
      testBinary: py,
      testArgs: [
        '-c',
        `import os,sys,pytest; sys.path.insert(0, os.path.abspath(${JSON.stringify(cfg.pyRoot)})); raise SystemExit(pytest.main(['-q', ${JSON.stringify(cfg.testFile)}]))`
      ],
      includeBuiltinSemantic: false,
      includeSyntacticAst: true,
      detectLatentBugs: false,
      minKillScoreThreshold: 0.75,
      maxAstMutants: 20,
      concurrency: 2,
      perMutantTimeoutMs: 15_000
    });
    console.log(cfg.name, {
      baselineTestsPassed: report.baselineTestsPassed,
      usedWarmPythonRunner: report.usedWarmPythonRunner,
      killed: report.killedCount,
      evaluated: report.validFaultsEvaluated,
      score: report.effectiveKillScore,
      survivors: report.provenUncaughtFaults.map((s) => `${s.line}:${s.description}`)
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

await verifyPatch({
  name: 'itsdangerous',
  srcRepo: path.join(os.tmpdir(), 'conclave-popular-oss', 'itsdangerous'),
  patchFile: 'contrib/upstream-prs/01-pallets-itsdangerous-signer-tests.patch',
  targetFile: 'src/itsdangerous/signer.py',
  testFile: 'tests/test_itsdangerous/test_signer.py',
  pyRoot: 'src'
});

await verifyPatch({
  name: 'markupsafe',
  srcRepo: path.join(os.tmpdir(), 'conclave-popular-oss', 'markupsafe'),
  patchFile: 'contrib/upstream-prs/02-pallets-markupsafe-subclass-escape-test.patch',
  targetFile: 'src/markupsafe/__init__.py',
  testFile: 'tests/test_markupsafe.py',
  pyRoot: 'src'
});
