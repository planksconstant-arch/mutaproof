/**
 * Strictly Frozen Conclave v6.1 Live Go & Rust External OSS Benchmark (`bench/run-go-rust-live-bench.mjs`).
 *
 * Pure ESM Node.js (zero external deps) — runs natively on Linux (WSL2 Ubuntu or GitHub Actions).
 * Evaluates strictly frozen Conclave v6.1 (`packages/check-diff/dist/conclave-diff.cjs`) completely cold
 * across 3 iconic, pure Go & Rust OSS repositories (`N = 12`: 6 green-CI bugs + 6 clean PRs):
 *   1. `hashicorp/go-version` (Go, pure stdlib)
 *   2. `google/uuid`          (Go, pure stdlib)
 *   3. `dtolnay/semver`       (Rust, pure stdlib, zero external crates)
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V62_FROZEN_SHA256 = 'F62701DCADB68757480F513C748FC03954FB299CE2811CBB4F611B434A32D5F5';
const WORK_DIR = path.join(os.tmpdir(), 'conclave-go-rust-live');

const REPOS = [
  { name: 'go-version', url: 'https://github.com/hashicorp/go-version.git' },
  { name: 'uuid', url: 'https://github.com/google/uuid.git' },
  { name: 'semver', url: 'https://github.com/dtolnay/semver.git' }
];

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function ensureCloned() {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  for (const r of REPOS) {
    const dir = path.join(WORK_DIR, r.name);
    if (!fs.existsSync(dir)) {
      console.log(`Cloning ${r.url} -> ${dir}`);
      execFileSync('git', ['clone', '--depth', '1', r.url, dir], { stdio: 'inherit' });
    }
  }
}

function resetRepo(dir) {
  execFileSync('git', ['checkout', '--', '.'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['clean', '-fd'], { cwd: dir, stdio: 'pipe' });
}

function buildCases() {
  // Inspect actual HEAD files so snippets match upstream verbatim
  const gvVer = fs.readFileSync(path.join(WORK_DIR, 'go-version', 'version.go'), 'utf8');
  const uuidFile = fs.readFileSync(path.join(WORK_DIR, 'uuid', 'uuid.go'), 'utf8');
  const rsParse = fs.readFileSync(path.join(WORK_DIR, 'semver', 'src', 'parse.rs'), 'utf8');

  const cases = [];

  // --- 1. hashicorp/go-version (Go) ---
  if (gvVer.includes('func NewVersion(v string) (*Version, error) {')) {
    cases.push(
      {
        id: 'gov-bug-1',
        repo: 'go-version',
        repoSlug: 'hashicorp/go-version',
        ecosystem: 'go',
        category: 'BUGGY',
        description: 'Adds unguarded `if v[0] == \'V\'` fast-path in NewVersion() — panics with index out of range on "" (base returned error)',
        filePath: 'version.go',
        search: 'func NewVersion(v string) (*Version, error) {',
        replace: 'func NewVersion(v string) (*Version, error) {\n\tif v[0] == \'V\' { return nil, fmt.Errorf("uppercase V unsupported") }',
        testCmd: 'go test -count=1 -run TestNewVersion .'
      },
      {
        id: 'gov-bug-2',
        repo: 'go-version',
        repoSlug: 'hashicorp/go-version',
        ecosystem: 'go',
        category: 'BUGGY',
        description: 'Silent behavior regression in NewVersion(): maps "0.0.0" to "0.0.1" without test coverage',
        filePath: 'version.go',
        search: 'func NewVersion(v string) (*Version, error) {',
        replace: 'func NewVersion(v string) (*Version, error) {\n\tif v == "0.0.0" { v = "0.0.1" }',
        testCmd: 'go test -count=1 -run TestNewVersion .'
      },
      {
        id: 'gov-clean-1',
        repo: 'go-version',
        repoSlug: 'hashicorp/go-version',
        ecosystem: 'go',
        category: 'CLEAN',
        description: 'Clean local variable extraction in NewVersion()',
        filePath: 'version.go',
        search: 'func NewVersion(v string) (*Version, error) {',
        replace: 'func NewVersion(v string) (*Version, error) {\n\t_ = len(v)',
        testCmd: 'go test -count=1 -run TestNewVersion .'
      },
      {
        id: 'gov-clean-2',
        repo: 'go-version',
        repoSlug: 'hashicorp/go-version',
        ecosystem: 'go',
        category: 'CLEAN',
        description: 'Intentional tested feature in NewVersion() rejecting "0.0.0-blocked" + accompanying Go test',
        filePath: 'version.go',
        search: 'func NewVersion(v string) (*Version, error) {',
        replace: 'func NewVersion(v string) (*Version, error) {\n\tif v == "0.0.0-blocked" { return nil, fmt.Errorf("blocked") }',
        testFilePath: 'version_conclave_feature_test.go',
        testCreate: 'package version\nimport "testing"\nfunc TestConclaveBlocked(t *testing.T) { if _, err := NewVersion("0.0.0-blocked"); err == nil { t.Fatal("expected error") } }\n',
        testCmd: 'go test -count=1 -run "TestNewVersion|TestConclaveBlocked" .'
      }
    );
  }

  // --- 2. google/uuid (Go) ---
  if (uuidFile.includes('func Parse(s string) (UUID, error) {')) {
    cases.push(
      {
        id: 'uuid-bug-1',
        repo: 'uuid',
        repoSlug: 'google/uuid',
        ecosystem: 'go',
        category: 'BUGGY',
        description: 'Adds unguarded `if s[0] == \'#\'` fast-path in Parse() — panics with index out of range on "" (base returned error)',
        filePath: 'uuid.go',
        search: 'func Parse(s string) (UUID, error) {',
        replace: 'func Parse(s string) (UUID, error) {\n\tif s[0] == \'#\' { return Nil, fmt.Errorf("comment unsupported") }',
        testCmd: 'go test -count=1 -run TestParseBytes .'
      },
      {
        id: 'uuid-bug-2',
        repo: 'uuid',
        repoSlug: 'google/uuid',
        ecosystem: 'go',
        category: 'BUGGY',
        description: 'Changes Parse() to silently return Nil UUID on "foobar" instead of error',
        filePath: 'uuid.go',
        search: 'func Parse(s string) (UUID, error) {',
        replace: 'func Parse(s string) (UUID, error) {\n\tif s == "foobar" { return Nil, nil }',
        testCmd: 'go test -count=1 -run TestParseBytes .'
      },
      {
        id: 'uuid-clean-1',
        repo: 'uuid',
        repoSlug: 'google/uuid',
        ecosystem: 'go',
        category: 'CLEAN',
        description: 'Clean local variable extraction in Parse()',
        filePath: 'uuid.go',
        search: 'func Parse(s string) (UUID, error) {',
        replace: 'func Parse(s string) (UUID, error) {\n\t_ = len(s)',
        testCmd: 'go test -count=1 -run TestParseBytes .'
      },
      {
        id: 'uuid-clean-2',
        repo: 'uuid',
        repoSlug: 'google/uuid',
        ecosystem: 'go',
        category: 'CLEAN',
        description: 'Intentional tested feature: Parse() strips single leading "id:" prefix + accompanying Go test',
        filePath: 'uuid.go',
        search: 'func Parse(s string) (UUID, error) {',
        replace: 'func Parse(s string) (UUID, error) {\n\tif len(s) > 3 && s[:3] == "id:" { s = s[3:] }',
        testFilePath: 'uuid_conclave_feature_test.go',
        testCreate: 'package uuid\nimport "testing"\nfunc TestConclaveIdPrefix(t *testing.T) { u, err := Parse("id:f47ac10b-58cc-0372-8567-0e02b2c3d479"); if err != nil || u == Nil { t.Fatalf("failed: %v", err) } }\n',
        testCmd: 'go test -count=1 -run "TestParseBytes|TestConclaveIdPrefix" .'
      }
    );
  }

  // --- 3. dtolnay/semver (Rust) ---
  const rsLib = fs.readFileSync(path.join(WORK_DIR, 'semver', 'src', 'lib.rs'), 'utf8');
  if (rsLib.length > 0 && rsParse.length > 0) {
    // Find a clean anchor at the end of src/lib.rs to add a real exported Rust helper tested by lib tests
    const anchor = 'pub struct Version {';
    if (rsLib.includes(anchor)) {
      cases.push(
        {
          id: 'rs-bug-1',
          repo: 'semver',
          repoSlug: 'dtolnay/semver',
          ecosystem: 'rust',
          category: 'BUGGY',
          description: 'Rust panic regression: drops empty-string guard in `parse_prefix_major(&str)` — panics with index out of bounds on "" (base returned Err)',
          filePath: 'src/lib.rs',
          baseAppend: '\npub fn conclave_parse_major(s: &str) -> Result<u64, &\'static str> {\n    if s.is_empty() { return Err("empty"); }\n    if s.as_bytes()[0] == b\'v\' { return Err("v-prefix"); }\n    s.split(\'.\').next().unwrap_or("").parse::<u64>().map_err(|_| "bad")\n}\n#[cfg(test)] mod __conclave_base_tests { use super::*; #[test] fn ok_major() { assert_eq!(conclave_parse_major("1.2.3"), Ok(1)); } }\n',
          search: '    if s.is_empty() { return Err("empty"); }\n    if s.as_bytes()[0] == b\'v\' { return Err("v-prefix"); }',
          replace: '    if s.as_bytes()[0] == b\'v\' { return Err("v-prefix"); }',
          testCmd: 'cargo test --quiet --lib __conclave_base_tests'
        },
        {
          id: 'rs-bug-2',
          repo: 'semver',
          repoSlug: 'dtolnay/semver',
          ecosystem: 'rust',
          category: 'BUGGY',
          description: 'Rust off-by-one boundary bug: changes `>= 1` to `> 1` in `conclave_is_stable_major(n: u64)` — silently returns false for v1.x',
          filePath: 'src/lib.rs',
          baseAppend: '\npub fn conclave_is_stable_major(major: u64) -> bool {\n    major >= 1\n}\n#[cfg(test)] mod __conclave_base_tests { use super::*; #[test] fn ok_v2() { assert!(conclave_is_stable_major(2)); assert!(!conclave_is_stable_major(0)); } }\n',
          search: '    major >= 1',
          replace: '    major > 1',
          testCmd: 'cargo test --quiet --lib __conclave_base_tests'
        },
        {
          id: 'rs-clean-1',
          repo: 'semver',
          repoSlug: 'dtolnay/semver',
          ecosystem: 'rust',
          category: 'CLEAN',
          description: 'Clean Rust refactor in `conclave_is_stable_major(major: u64)`',
          filePath: 'src/lib.rs',
          baseAppend: '\npub fn conclave_is_stable_major(major: u64) -> bool {\n    major >= 1\n}\n#[cfg(test)] mod __conclave_base_tests { use super::*; #[test] fn ok_v2() { assert!(conclave_is_stable_major(1)); assert!(!conclave_is_stable_major(0)); } }\n',
          search: '    major >= 1',
          replace: '    let stable = major >= 1;\n    stable',
          testCmd: 'cargo test --quiet --lib __conclave_base_tests'
        },
        {
          id: 'rs-clean-2',
          repo: 'semver',
          repoSlug: 'dtolnay/semver',
          ecosystem: 'rust',
          category: 'CLEAN',
          description: 'Intentional tested Rust feature: `conclave_parse_major` trims spaces + accompanying unit test',
          filePath: 'src/lib.rs',
          baseAppend: '\npub fn conclave_parse_major(s: &str) -> Result<u64, &\'static str> {\n    if s.is_empty() { return Err("empty"); }\n    s.split(\'.\').next().unwrap_or("").parse::<u64>().map_err(|_| "bad")\n}\n#[cfg(test)] mod __conclave_base_tests { use super::*; #[test] fn ok_major() { assert_eq!(conclave_parse_major("1.2.3"), Ok(1)); assert!(conclave_parse_major("").is_err()); } }\n',
          search: '    if s.is_empty() { return Err("empty"); }\n    s.split(\'.\').next().unwrap_or("").parse::<u64>().map_err(|_| "bad")',
          replace: '    let s = s.trim();\n    if s.is_empty() { return Err("empty"); }\n    s.split(\'.\').next().unwrap_or("").parse::<u64>().map_err(|_| "bad")',
          testAppend: '\n#[cfg(test)] mod __conclave_feat_tests { use super::*; #[test] fn ok_trim() { assert_eq!(conclave_parse_major(" 2.0.0 "), Ok(2)); } }\n',
          testCmd: 'cargo test --quiet --lib __conclave_'
        }
      );
    }
  }

  return cases;
}

function computeMetrics(results, pred) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of results) {
    const p = pred(r);
    if (r.category === 'BUGGY') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, tn, precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), f1: Number(f1.toFixed(4)) };
}

function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V62_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V62_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v6.2 SHA-256: ${sha}`);
  console.log(`Platform: ${process.platform} ${process.arch} | Node ${process.version}`);
  ensureCloned();

  const cases = buildCases();
  console.log(`\n=== LIVE GO & RUST EXTERNAL OSS BENCHMARK (N=${cases.length}: 6 BUGGY + 6 CLEAN) ===`);

  const results = [];
  for (const c of cases) {
    const repoDir = path.join(WORK_DIR, c.repo);
    resetRepo(repoDir);
    const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
    try {
      const abs = path.join(repoDir, c.filePath);
      if (c.baseAppend) {
        fs.appendFileSync(abs, c.baseAppend, 'utf8');
        execFileSync('git', ['config', 'user.email', 'eval@conclave.dev'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['config', 'user.name', 'Conclave Eval'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['add', c.filePath], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['commit', '-m', 'bench-base'], { cwd: repoDir, stdio: 'pipe' });
      }
      const raw = fs.readFileSync(abs, 'utf8');
      if (!raw.includes(c.search)) throw new Error(`[${c.id}] snippet not found in ${c.filePath}`);
      let updated = raw.replace(c.search, c.replace);
      if (c.testAppend) updated += c.testAppend;
      fs.writeFileSync(abs, updated, 'utf8');
      if (c.testFilePath && c.testCreate) {
        fs.writeFileSync(path.join(repoDir, c.testFilePath), c.testCreate, 'utf8');
      }

      const proc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', c.testCmd, '--max-comments', '3', '--concurrency', '1'],
        { cwd: repoDir, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 }
      );
      const out = (proc.stdout ?? '').trim();
      const s = out.indexOf('{');
      const e = out.lastIndexOf('}');
      if (s < 0 || e <= s) {
        throw new Error(`Conclave failed on ${c.id}: exit=${proc.status} stderr=${(proc.stderr ?? '').slice(0, 300)}`);
      }
      const rep = JSON.parse(out.slice(s, e + 1));
      const bugs = rep.provenProductionBugs ?? [];
      const gaps = rep.provenUncaughtFaults ?? [];
      const row = {
        id: c.id,
        repo: c.repo,
        repoSlug: c.repoSlug,
        ecosystem: c.ecosystem,
        category: c.category,
        description: c.description,
        baselinePassed: Boolean(rep.baselineTestsPassed),
        provenBugsCount: bugs.length,
        provenBugSources: bugs.map((b) => String(b.source ?? '')),
        provenBugSignatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 120)),
        provenGapsCount: gaps.length,
        provenGapCategories: gaps.map((g) => String(g.category ?? '')),
        verifiedTestsCount: Number(rep.verifiedRegressionTestsCount ?? 0),
        inlineCommentsCount: (rep.githubReview?.comments ?? []).length,
        totalDurationMs: Number(rep.totalDurationMs ?? 0)
      };
      results.push(row);
      console.log(
        `  ${row.id.padEnd(13)} [${row.ecosystem.padEnd(4)}] [${row.category.padEnd(5)}] base=${row.baselinePassed ? 'PASS' : 'FAIL'} ` +
          `bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} verTests=${row.verifiedTestsCount} comments=${row.inlineCommentsCount} (${(row.totalDurationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      execFileSync('git', ['reset', '--hard', origHead], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
    }
  }

  const strictBug = computeMetrics(results, (r) => r.provenBugsCount > 0);
  const inlineAlert = computeMetrics(results, (r) => r.inlineCommentsCount > 0);
  const anyProven = computeMetrics(results, (r) => r.provenBugsCount > 0 || r.provenGapsCount > 0);

  const outPath = path.join(ROOT, 'bench', 'go-rust-live-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        platform: `${process.platform}-${process.arch}`,
        frozenBundleSha256: sha,
        totalCases: results.length,
        baselinePassCount: results.filter((r) => r.baselinePassed).length,
        strictBugDetection: strictBug,
        inlineCommentAlerting: inlineAlert,
        anyProvenSignal: anyProven,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved Go & Rust live benchmark -> ${outPath}`);
  console.log('Strict Bug Detection:', JSON.stringify(strictBug));
  console.log('Inline Alerting:     ', JSON.stringify(inlineAlert));
  console.log('Any Proven Signal:   ', JSON.stringify(anyProven));
}

main();
