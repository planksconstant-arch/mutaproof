#!/usr/bin/env node
/**
 * Formats Conclave `certify` + `risk-check` JSON outputs into a crisp 1-screen GitHub PR Markdown comment.
 * Usage: node scripts/format-pr-comment.mjs <certify-output.json> [risk-output.json]
 */

import fs from 'node:fs';
import path from 'node:path';

const certPath = process.argv[2];
const riskPath = process.argv[3];

if (!certPath) {
  console.error('Usage: node scripts/format-pr-comment.mjs <certify.json> [risk.json]');
  process.exit(1);
}

const cert = JSON.parse(fs.readFileSync(path.resolve(certPath), 'utf8'));
const risk = riskPath && fs.existsSync(riskPath) ? JSON.parse(fs.readFileSync(path.resolve(riskPath), 'utf8')) : null;

// Support Open-Source ACH `conclave check-diff` reports directly!
if (typeof cert.engine === 'string' && cert.engine.startsWith('conclave-ach-hybrid') && typeof cert.markdownComment === 'string') {
  process.stdout.write(cert.markdownComment.trimEnd() + '\n');
  process.exit(0);
}

const badge = cert.overallCertified ? 'VERIFIED (`in-toto` v1)' : cert.advisory ? 'ADVISORY (`in-toto` v1)' : 'BLOCKED (`in-toto` v1)';
const trustMode = cert.trustBoundary?.signingMode ?? 'unspecified';
const mut = cert.proofs?.diffMutation ?? {};
const sem = cert.proofs?.semantic ?? {};
const arch = cert.proofs?.architecture ?? {};
const mcp = cert.proofs?.mcpSupplyChain ?? {};
const survivors = Array.isArray(cert.survivingMutants) ? cert.survivingMutants : [];

const lines = [
  `## Conclave Merge Gate — ${badge}`,
  '',
  `| Proof / Signal | Status | Details |`,
  `|---|---|---|`,
  `| **Ed25519 Trust Boundary** | \`${trustMode}\` | Cert \`${cert.certificateId ?? 'n/a'}\` · Merkle \`${String(cert.pccMerkleRoot ?? '').slice(0, 12)}\` |`,
  `| **Semantic & Security (TS + Python)** | ${sem.passed ? 'PASS' : 'FAIL'} | TS errors: \`${sem.compilerErrorsCount ?? 0}\`, floating promises: \`${sem.floatingPromisesCount ?? 0}\`, security: \`${sem.securityErrorsCount ?? 0}\`, Python: \`${sem.pythonErrorsCount ?? 0}\` |`,
  `| **Diff-Scoped Mutation Testing** | ${mut.passedThreshold ? 'PASS' : 'FAIL'} | Killed \`${mut.killedCount ?? 0}/${mut.totalMutantsGenerated ?? 0}\` (\`${((mut.mutationKillScore ?? 0) * 100).toFixed(1)}%\` vs min \`${((mut.minKillScoreThreshold ?? 0.85) * 100).toFixed(0)}%\`) |`,
  `| **Architecture (Tarjan SCC)** | ${arch.passed ? 'PASS' : 'FAIL'} | Cycles: \`${arch.circularCyclesCount ?? 0}\`, layer violations: \`${arch.layerViolationsCount ?? 0}\` |`,
  `| **MCP Supply-Chain Audit Chain** | ${mcp.chainValid === false ? 'TAMPERED' : 'VALID'} | Entries: \`${mcp.proxyAuditEntriesCount ?? 0}\`, quarantined: \`${mcp.quarantinedToolsCount ?? 0}\`, blocked: \`${mcp.blockedCallsCount ?? 0}\` |`
];

if (risk) {
  lines.push(
    `| **Auto-Engagement Risk Tier** | \`${risk.riskTier}\` | Score \`${risk.riskScore}/${risk.escalationThreshold}\`, max blast radius: \`${risk.maxBlastRadius}\` callers |`
  );
}

if (survivors.length > 0) {
  lines.push('', '### Surviving Diff Mutants (Add Tests for These Exact Lines)');
  for (const m of survivors.slice(0, 8)) {
    lines.push(`- \`${m.filePath}:${m.line}\` — \`${m.originalText}\` -> \`${m.mutatedText}\` (${m.operatorKind})`);
  }
}

if (Array.isArray(cert.blockingReasons) && cert.blockingReasons.length > 0) {
  lines.push('', '### Blocking Reasons');
  for (const r of cert.blockingReasons) {
    lines.push(`- ${r}`);
  }
}

process.stdout.write(lines.join('\n') + '\n');
