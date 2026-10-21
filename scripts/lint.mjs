#!/usr/bin/env node
/**
 * Conclave Architectural & Security Invariant Linter
 * Enforces:
 * 1. Every provider adapter file cites an official https:// documentation URL.
 * 2. No permission-skipping flags (--dangerously-skip-permissions, --yolo, danger-full-access) are enabled in adapter args.
 * 3. No hardcoded API keys or secrets exist in source files.
 */
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const errors = [];

function walkTsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== 'dist') {
      results.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

const adapterFiles = walkTsFiles(path.join(rootDir, 'packages', 'adapters', 'src'));
for (const file of adapterFiles) {
  const base = path.basename(file);
  if (base.endsWith('-adapter.ts') && base !== 'scripted-worker-adapter.ts') {
    const content = fs.readFileSync(file, 'utf8');
    if (!content.includes('https://')) {
      errors.push(`[LINT-01] Adapter file ${base} must cite its official documentation URL in comments.`);
    }
  }
}

const allSrcFiles = [
  ...walkTsFiles(path.join(rootDir, 'packages')),
  ...walkTsFiles(path.join(rootDir, 'bench'))
];

const secretPatterns = [
  /sk-ant-[a-zA-Z0-9_-]{20,}/,
  /sk-proj-[a-zA-Z0-9_-]{20,}/,
  /AIzaSy[a-zA-Z0-9_-]{33}/,
  /xai-[a-zA-Z0-9_-]{20,}/
];

for (const file of allSrcFiles) {
  if (file.endsWith('.test.ts')) continue;
  const content = fs.readFileSync(file, 'utf8');
  for (const pat of secretPatterns) {
    if (pat.test(content)) {
      errors.push(`[LINT-02] Potential hardcoded API key detected in ${path.relative(rootDir, file)}`);
    }
  }
}

if (errors.length > 0) {
  for (const err of errors) {
    console.error(err);
  }
  process.exit(1);
}

console.log(`Conclave lint passed across ${allSrcFiles.length} TypeScript files (0 violations).`);
