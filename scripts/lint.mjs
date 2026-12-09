#!/usr/bin/env node
/**
 * Conclave Security & Hygiene Linter
 * Enforces:
 *   1. [LINT-01] No hardcoded API keys or secrets exist in source files.
 *   2. [LINT-02] No forbidden permission-skipping CLI flags exist in source files.
 */
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const errors = [];

function walkCodeFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== 'dist') {
      results.push(...walkCodeFiles(full));
    } else if (entry.isFile() && /\.(?:ts|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const secretPatterns = [
  /sk-ant-[a-zA-Z0-9_-]{20,}/,
  /sk-proj-[a-zA-Z0-9_-]{20,}/,
  /sk-live-[a-zA-Z0-9_-]{20,}/,
  /AIzaSy[a-zA-Z0-9_-]{33}/,
  /xai-[a-zA-Z0-9_-]{20,}/,
  /ghp_[a-zA-Z0-9]{20,}/,
  /github_pat_[a-zA-Z0-9_]{20,}/
];

const forbiddenFlags = [
  /--dangerously-skip-permissions\b/,
  /--yolo\b/,
  /\bdanger-full-access\b/
];

const allSrcFiles = [
  ...walkCodeFiles(path.join(rootDir, 'packages')),
  ...walkCodeFiles(path.join(rootDir, 'bench')),
  ...walkCodeFiles(path.join(rootDir, 'bin'))
];

for (const file of allSrcFiles) {
  if (file.endsWith('.test.ts')) continue;
  const content = fs.readFileSync(file, 'utf8');
  for (const pat of secretPatterns) {
    if (pat.test(content)) {
      errors.push(`[LINT-01] Potential hardcoded API key detected in ${path.relative(rootDir, file)}`);
    }
  }
  for (const pat of forbiddenFlags) {
    if (pat.test(content)) {
      errors.push(`[LINT-02] Forbidden permission-skipping flag detected in ${path.relative(rootDir, file)}`);
    }
  }
}

if (errors.length > 0) {
  for (const err of errors) console.error(err);
  process.exit(1);
}

console.log(`Conclave lint passed across ${allSrcFiles.length} source files (0 violations).`);
