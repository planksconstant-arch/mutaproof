/**
 * Empirically verifies all 3 real unfixed OSS bugs & patches in `contrib/real-world-bugs/`
 * against fresh clones of upstream `HEAD`:
 *   1. Confirms the minimal repro FAILS on unmodified upstream HEAD (proving the bug is real & unfixed)
 *   2. Applies our `.patch` cleanly via `git apply --ignore-whitespace`
 *   3. Confirms the minimal repro PASSES after patch
 *   4. Confirms the upstream repository's own `pytest` suite PASSES 100%
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverPythonToolchain } from '../../packages/check-diff/dist/index.js';

const py = discoverPythonToolchain().pytestPythonBin;
if (!py) throw new Error('Python + pytest required');

function runPy(cwd, pyRoot, code) {
  const env = { ...process.env, PYTHONPATH: path.resolve(cwd, pyRoot), PYTHONDONTWRITEBYTECODE: '1' };
  const r = spawnSync(py, ['-c', code], { cwd, env, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim() };
}

function runPytest(cwd, pyRoot, testFiles) {
  const env = { ...process.env, PYTHONPATH: path.resolve(cwd, pyRoot), PYTHONDONTWRITEBYTECODE: '1' };
  const r = spawnSync(py, ['-m', 'pytest', '-q', '-o', 'addopts=', ...testFiles], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true
  });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().slice(-400) };
}

async function verifyBug(cfg) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `conclave-realbug-${cfg.id}-`));
  try {
    await fs.cp(cfg.repoCache, tmp, { recursive: true });
    const before = runPy(tmp, cfg.pyRoot, cfg.reproCode);
    if (before.ok) {
      throw new Error(`${cfg.id}: expected repro to FAIL on unmodified HEAD, but it passed!`);
    }
    const ap = spawnSync('git', ['apply', '--ignore-whitespace', path.resolve(cfg.patchPath)], {
      cwd: tmp,
      encoding: 'utf8',
      windowsHide: true
    });
    if (ap.status !== 0) {
      throw new Error(`${cfg.id}: git apply failed: ${ap.stderr}`);
    }
    const after = runPy(tmp, cfg.pyRoot, cfg.reproCode);
    if (!after.ok) {
      throw new Error(`${cfg.id}: repro still failed after patch:\n${after.output}`);
    }
    const upstreamSuite = runPytest(tmp, cfg.pyRoot, cfg.testFiles);
    if (!upstreamSuite.ok) {
      throw new Error(`${cfg.id}: upstream pytest failed after patch:\n${upstreamSuite.output}`);
    }
    console.log(`[VERIFIED REAL BUG] ${cfg.id}:`, {
      bugReproducedOnHead: !before.ok,
      fixedByPatch: after.ok,
      upstreamPytestPassed: upstreamSuite.ok,
      pytestTail: upstreamSuite.output.split(/\r?\n/).slice(-1)[0]
    });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

const huntBase = path.join(os.tmpdir(), 'conclave-bug-hunt-head');

await verifyBug({
  id: '01-psf-requests-guess-filename-bytes',
  repoCache: path.join(huntBase, 'psf__requests'),
  pyRoot: 'src',
  patchPath: 'contrib/real-world-bugs/01-psf-requests-guess-filename-bytes-bug.patch',
  testFiles: ['tests/test_utils.py'],
  reproCode: [
    'from types import SimpleNamespace',
    'from requests.utils import guess_filename',
    'assert guess_filename(SimpleNamespace(name="<stdin>")) is None',
    'assert guess_filename(SimpleNamespace(name=b"<stdin>")) is None',
    'assert guess_filename(SimpleNamespace(name=b"/tmp/data.bin")) == b"data.bin"'
  ].join('\n')
});

await verifyBug({
  id: '02-jmespath-contains-crash-and-bool',
  repoCache: path.join(huntBase, 'jmespath__jmespath.py'),
  pyRoot: '.',
  patchPath: 'contrib/real-world-bugs/02-jmespath-contains-crash-and-bool-confusion.patch',
  testFiles: ['tests'],
  reproCode: [
    'import jmespath',
    'assert jmespath.search("contains(a, `123`)", {"a": "foobar"}) is False',
    'assert jmespath.search("contains(`[true]`, `1`)", {}) is False',
    'assert jmespath.search("contains(`[0]`, `false`)", {}) is False',
    'assert jmespath.search("contains(`[true]`, `true`)", {}) is True',
    'assert jmespath.search("contains(a, `\\"bar\\"`) ", {"a": "foobar"}) is True'
  ].join('\n')
});

await verifyBug({
  id: '03-jmespath-mixed-order-comparison',
  repoCache: path.join(huntBase, 'jmespath__jmespath.py'),
  pyRoot: '.',
  patchPath: 'contrib/real-world-bugs/03-jmespath-mixed-order-comparison-crash.patch',
  testFiles: ['tests'],
  reproCode: [
    'import jmespath',
    'assert jmespath.search("a < b", {"a": 1, "b": "2"}) is None',
    'assert jmespath.search("a > b", {"a": "2", "b": 1}) is None',
    'assert jmespath.search("a < b", {"a": 1, "b": 2}) is True',
    'assert jmespath.search("a < b", {"a": "a", "b": "b"}) is True'
  ].join('\n')
});
