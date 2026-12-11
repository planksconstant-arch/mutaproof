/**
 * Strictly Frozen Conclave v7.0 Live Go & Rust External OSS Benchmark (`bench/run-go-rust-live-bench.mjs`).
 *
 * Pure ESM Node.js (zero external deps) — runs natively on Linux (WSL2 Ubuntu or GitHub Actions).
 * Evaluates strictly frozen Conclave v7.0 (`packages/check-diff/dist/conclave-diff.cjs`) completely cold
 * across 4 iconic, pure stdlib Go & Rust OSS repositories (`N = 16`: 8 green-CI bugs + 8 clean PRs),
 * targeting 100% REAL UPSTREAM FUNCTIONS (ZERO synthetic helpers!):
 *   1. `hashicorp/go-version` — real `NewSemver(v string)` (`version.go`)
 *   2. `google/uuid`          — real `Parse(s string)` (`uuid.go`)
 *   3. `dtolnay/semver`       — real `impl Version { pub fn parse(text: &str) }` (`src/lib.rs`, `#![no_std]`)
 *   4. `tailhook/humantime`   — real `pub fn parse_duration(s: &str)` (`src/duration.rs`)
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
const EXPECTED_V70_FROZEN_SHA256 = '3259B7186B987D99F2C2483B5FB2222287EB3FCC5A1FB24E6E02763DA512A662';
const WORK_DIR = path.join(os.tmpdir(), 'conclave-go-rust-live');

const REPOS = [
  { name: 'go-version', url: 'https://github.com/hashicorp/go-version.git' },
  { name: 'uuid', url: 'https://github.com/google/uuid.git' },
  { name: 'semver', url: 'https://github.com/dtolnay/semver.git' },
  { name: 'humantime', url: 'https://github.com/tailhook/humantime.git' }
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
  const cases = [];

  // --- 1. hashicorp/go-version (Go — real upstream `NewSemver`) ---
  cases.push(
    {
      id: 'gov-bug-1',
      repo: 'go-version',
      repoSlug: 'hashicorp/go-version',
      ecosystem: 'go',
      category: 'BUGGY',
      description: 'Real `NewSemver(v string)`: adds unguarded `if len(v) > 0 && v[0] == \' \' && v[1] == \' \'` whitespace check — panics with index out of range [1] on " " (green CI, base returned error)',
      filePath: 'version.go',
      search: 'func NewSemver(v string) (*Version, error) {',
      replace: 'func NewSemver(v string) (*Version, error) {\n\tif len(v) > 0 && v[0] == \' \' && v[1] == \' \' { return nil, fmt.Errorf("double space") }',
      testCmd: 'go test -count=1 -run TestNewSemver .'
    },
    {
      id: 'gov-bug-2',
      repo: 'go-version',
      repoSlug: 'hashicorp/go-version',
      ecosystem: 'go',
      category: 'BUGGY',
      description: 'Real `NewSemver(v string)`: silently rewrites "foobar" -> "1.0.0" instead of returning parse error',
      filePath: 'version.go',
      search: 'func NewSemver(v string) (*Version, error) {',
      replace: 'func NewSemver(v string) (*Version, error) {\n\tif v == "foobar" { v = "1.0.0" }',
      testCmd: 'go test -count=1 -run TestNewSemver .'
    },
    {
      id: 'gov-clean-1',
      repo: 'go-version',
      repoSlug: 'hashicorp/go-version',
      ecosystem: 'go',
      category: 'CLEAN',
      description: 'Real `NewSemver(v string)`: clean local variable refactor',
      filePath: 'version.go',
      search: 'func NewSemver(v string) (*Version, error) {',
      replace: 'func NewSemver(v string) (*Version, error) {\n\t_ = len(v)',
      testCmd: 'go test -count=1 -run TestNewSemver .'
    },
    {
      id: 'gov-clean-2',
      repo: 'go-version',
      repoSlug: 'hashicorp/go-version',
      ecosystem: 'go',
      category: 'CLEAN',
      description: 'Real `NewSemver(v string)`: intentional tested feature rejecting "0.0.0-blocked" + Go test',
      filePath: 'version.go',
      search: 'func NewSemver(v string) (*Version, error) {',
      replace: 'func NewSemver(v string) (*Version, error) {\n\tif v == "0.0.0-blocked" { return nil, fmt.Errorf("blocked") }',
      testFilePath: 'version_conclave_feature_test.go',
      testCreate: 'package version\nimport "testing"\nfunc TestConclaveBlocked(t *testing.T) { if _, err := NewSemver("0.0.0-blocked"); err == nil { t.Fatal("expected error") } }\n',
      testCmd: 'go test -count=1 -run "TestNewSemver|TestConclaveBlocked" .'
    }
  );

  // --- 2. google/uuid (Go — real upstream `Parse`) ---
  cases.push(
    {
      id: 'uuid-bug-1',
      repo: 'uuid',
      repoSlug: 'google/uuid',
      ecosystem: 'go',
      category: 'BUGGY',
      description: 'Real `Parse(s string)`: adds unguarded `if s[0] == \'#\'` fast-path — panics on "" (base returned error)',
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
      description: 'Real `Parse(s string)`: silently returns Nil UUID on "foobar" instead of error',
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
      description: 'Real `Parse(s string)`: clean local variable refactor',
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
      description: 'Real `Parse(s string)`: intentional tested feature stripping "id:" prefix + Go test',
      filePath: 'uuid.go',
      search: 'func Parse(s string) (UUID, error) {',
      replace: 'func Parse(s string) (UUID, error) {\n\tif len(s) > 3 && s[:3] == "id:" { s = s[3:] }',
      testFilePath: 'uuid_conclave_feature_test.go',
      testCreate: 'package uuid\nimport "testing"\nfunc TestConclaveIdPrefix(t *testing.T) { u, err := Parse("id:f47ac10b-58cc-0372-8567-0e02b2c3d479"); if err != nil || u == Nil { t.Fatalf("failed: %v", err) } }\n',
      testCmd: 'go test -count=1 -run "TestParseBytes|TestConclaveIdPrefix" .'
    }
  );

  // --- 3. dtolnay/semver (Rust #![no_std] — 100% REAL upstream `impl Version { pub fn parse }`, ZERO synthetic helpers!) ---
  cases.push(
    {
      id: 'semver-bug-1',
      repo: 'semver',
      repoSlug: 'dtolnay/semver',
      ecosystem: 'rust',
      category: 'BUGGY',
      description: 'Real `Version::parse(text: &str)`: adds unguarded `if text.starts_with(\' \') && text.as_bytes()[1] == b\' \'` — panics with index out of bounds [1] on " " (green CI, base returned Err)',
      filePath: 'src/lib.rs',
      search: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        Version::from_str(text)\n    }',
      replace: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        if text.starts_with(\' \') && text.as_bytes()[1] == b\' \' { return Version::from_str(&text[2..]); }\n        Version::from_str(text)\n    }',
      testCmd: 'cargo test --quiet --test test_version test_parse'
    },
    {
      id: 'semver-bug-2',
      repo: 'semver',
      repoSlug: 'dtolnay/semver',
      ecosystem: 'rust',
      category: 'BUGGY',
      description: 'Real `Version::parse(text: &str)`: silently accepts "foobar" as 0.0.0 without test coverage',
      filePath: 'src/lib.rs',
      search: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        Version::from_str(text)\n    }',
      replace: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        if text == "foobar" { return Ok(Version::new(0, 0, 0)); }\n        Version::from_str(text)\n    }',
      testCmd: 'cargo test --quiet --test test_version test_parse'
    },
    {
      id: 'semver-clean-1',
      repo: 'semver',
      repoSlug: 'dtolnay/semver',
      ecosystem: 'rust',
      category: 'CLEAN',
      description: 'Real `Version::parse(text: &str)`: clean local variable refactor',
      filePath: 'src/lib.rs',
      search: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        Version::from_str(text)\n    }',
      replace: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        let input = text;\n        Version::from_str(input)\n    }',
      testCmd: 'cargo test --quiet --test test_version test_parse'
    },
    {
      id: 'semver-clean-2',
      repo: 'semver',
      repoSlug: 'dtolnay/semver',
      ecosystem: 'rust',
      category: 'CLEAN',
      description: 'Real `Version::parse(text: &str)`: intentional tested feature accepting "ver:" prefix + Rust test',
      filePath: 'src/lib.rs',
      search: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        Version::from_str(text)\n    }',
      replace: '    pub fn parse(text: &str) -> Result<Self, Error> {\n        let cleaned = text.strip_prefix("ver:").unwrap_or(text);\n        Version::from_str(cleaned)\n    }',
      testAppend: '\n#[cfg(test)] mod __conclave_semver_feat { use super::*; #[test] fn ok_ver_prefix() { assert_eq!(Version::parse("ver:1.2.3").unwrap(), Version::new(1, 2, 3)); } }\n',
      testCmd: 'cargo test --quiet --lib __conclave_semver_feat'
    }
  );

  // --- 4. tailhook/humantime (Rust — 100% REAL upstream `pub fn parse_duration(s: &str)`, ZERO synthetic helpers!) ---
  cases.push(
    {
      id: 'ht-bug-1',
      repo: 'humantime',
      repoSlug: 'tailhook/humantime',
      ecosystem: 'rust',
      category: 'BUGGY',
      description: 'Real `parse_duration(s: &str)`: adds unguarded `s.as_bytes()[0]` check — panics on "" (base returned Err)',
      filePath: 'src/duration.rs',
      search: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    if s == "0" {',
      replace: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    if s.as_bytes()[0] == b\'+\' { return Ok(Duration::ZERO); }\n    if s == "0" {',
      testCmd: 'cargo test --quiet --lib duration::test::test_units'
    },
    {
      id: 'ht-bug-2',
      repo: 'humantime',
      repoSlug: 'tailhook/humantime',
      ecosystem: 'rust',
      category: 'BUGGY',
      description: 'Real `parse_duration(s: &str)`: silently parses "foobar" as Duration::ZERO instead of returning Err',
      filePath: 'src/duration.rs',
      search: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    if s == "0" {',
      replace: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    if s == "foobar" { return Ok(Duration::ZERO); }\n    if s == "0" {',
      testCmd: 'cargo test --quiet --lib duration::test::test_units'
    },
    {
      id: 'ht-clean-1',
      repo: 'humantime',
      repoSlug: 'tailhook/humantime',
      ecosystem: 'rust',
      category: 'CLEAN',
      description: 'Real `parse_duration(s: &str)`: clean local variable refactor',
      filePath: 'src/duration.rs',
      search: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    if s == "0" {',
      replace: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    let raw = s;\n    if raw == "0" {',
      testCmd: 'cargo test --quiet --lib duration::test::test_units'
    },
    {
      id: 'ht-clean-2',
      repo: 'humantime',
      repoSlug: 'tailhook/humantime',
      ecosystem: 'rust',
      category: 'CLEAN',
      description: 'Real `parse_duration(s: &str)`: intentional tested feature accepting "zero" alias + Rust test',
      filePath: 'src/duration.rs',
      search: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    if s == "0" {',
      replace: 'pub fn parse_duration(s: &str) -> Result<Duration, Error> {\n    if s == "zero" { return Ok(Duration::ZERO); }\n    if s == "0" {',
      testAppend: '\n#[cfg(test)] mod __conclave_ht_feat { use super::*; #[test] fn ok_zero_alias() { assert_eq!(parse_duration("zero"), Ok(Duration::ZERO)); } }\n',
      testCmd: 'cargo test --quiet --lib __conclave_ht_feat'
    }
  );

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
  if (sha !== EXPECTED_V70_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V70_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v7.0 SHA-256: ${sha}`);
  console.log(`Platform: ${process.platform} ${process.arch} | Node ${process.version}`);
  ensureCloned();

  const cases = buildCases();
  console.log(`\n=== LIVE GO & RUST REAL UPSTREAM OSS BENCHMARK (N=${cases.length}: 8 BUGGY + 8 CLEAN, ZERO SYNTHETIC HELPERS) ===`);

  const results = [];
  for (const c of cases) {
    const repoDir = path.join(WORK_DIR, c.repo);
    resetRepo(repoDir);
    const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
    try {
      const abs = path.join(repoDir, c.filePath);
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
        provenBugSignatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 140)),
        provenGapsCount: gaps.length,
        provenGapCategories: gaps.map((g) => String(g.category ?? '')),
        verifiedTestsCount: Number(rep.verifiedRegressionTestsCount ?? 0),
        inlineCommentsCount: (rep.githubReview?.comments ?? []).length,
        totalDurationMs: Number(rep.totalDurationMs ?? 0)
      };
      results.push(row);
      console.log(
        `  ${row.id.padEnd(14)} [${row.ecosystem.padEnd(4)}] [${row.category.padEnd(5)}] base=${row.baselinePassed ? 'PASS' : 'FAIL'} ` +
          `bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} verTests=${row.verifiedTestsCount} comments=${row.inlineCommentsCount} (${(row.totalDurationMs / 1000).toFixed(1)}s)`
      );
      if (row.provenBugSignatures.length > 0) {
        console.log(`      sig: ${row.provenBugSignatures.join(' | ')}`);
      }
    } finally {
      execFileSync('git', ['reset', '--hard', origHead], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
    }
  }

  const strictBug = computeMetrics(results, (r) => r.provenBugsCount > 0);
  const inlineAlert = computeMetrics(results, (r) => r.inlineCommentsCount > 0);
  const anyProven = computeMetrics(results, (r) => r.provenBugsCount > 0 || r.provenGapsCount > 0);

  const outPath = path.join(ROOT, 'bench', 'go-rust-live-v7-results.json');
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
  console.log(`\nSaved Go & Rust v7.0 live benchmark -> ${outPath}`);
  console.log('Strict Bug Detection:', JSON.stringify(strictBug));
  console.log('Inline Alerting:     ', JSON.stringify(inlineAlert));
  console.log('Any Proven Signal:   ', JSON.stringify(anyProven));
}

main();
