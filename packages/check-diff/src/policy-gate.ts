/**
 * Conclave Enterprise Policy Gate, Air-Gap Enforcer & OASIS SARIF 2.1.0 Exporter (`policy-gate.ts`).
 *
 * ZERO external runtime dependencies. Designed for self-hosted, regulated, and air-gapped CI:
 *   1. `assertAirGapPolicy()` — enforces strict VPC/air-gap egress control before any LLM HTTP call.
 *   2. `evaluateEnterprisePolicy()` — evaluates merge-blocking org policies (`failOnProvenBugs`,
 *      `minMutationKillRate`, `maxSurvivingGaps`, `requireCiAttestation`).
 *   3. `renderSarif210()` — exports mechanically proven bugs & verified test gaps as standard
 *      OASIS SARIF 2.1.0 JSON for GitHub Code Scanning / GitLab Security Dashboards.
 */

import fs from 'node:fs/promises';
import type { AchDiffCheckReport } from './ach-engine.js';

export interface ConclaveEnterprisePolicy {
  /** Block merge if any mechanically proven bug is found (default: true) */
  failOnProvenBugs?: boolean;
  /** Minimum diff-scoped mutation kill rate [0..1] when at least 1 mutant ran */
  minMutationKillRate?: number;
  /** Optional cap on surviving untested mutation gaps */
  maxSurvivingGaps?: number;
  /** Require a valid CI-only Ed25519 in-toto v1 attestation on the run */
  requireCiAttestation?: boolean;
  /** Enforce air-gapped execution: reject non-loopback LLM URLs unless host is in allowedLlmHosts */
  airGapped?: boolean;
  /** Explicitly allowlisted internal VPC/private LLM hostnames when airGapped=true */
  allowedLlmHosts?: string[];
}

export interface PolicyEvaluationResult {
  passed: boolean;
  violations: string[];
  summary: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function checkAirGapLlmUrl(
  llmUrl: string | undefined,
  policy: Pick<ConclaveEnterprisePolicy, 'airGapped' | 'allowedLlmHosts'>
): { allowed: boolean; reason?: string } {
  if (!policy.airGapped || !llmUrl || !llmUrl.trim()) {
    return { allowed: true };
  }
  try {
    const parsed = new URL(llmUrl);
    const host = parsed.hostname.toLowerCase();
    const allowlist = new Set((policy.allowedLlmHosts ?? []).map((h) => h.toLowerCase()));
    if (LOOPBACK_HOSTS.has(host) || allowlist.has(host)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `AIR_GAP_VIOLATION: LLM endpoint host "${host}" is not loopback or in policy.allowedLlmHosts`
    };
  } catch {
    return {
      allowed: false,
      reason: `AIR_GAP_VIOLATION: Invalid LLM URL "${llmUrl}"`
    };
  }
}

export async function loadEnterprisePolicy(policyPath: string): Promise<ConclaveEnterprisePolicy> {
  const raw = await fs.readFile(policyPath, 'utf8');
  return JSON.parse(raw) as ConclaveEnterprisePolicy;
}

export function evaluateEnterprisePolicy(
  report: AchDiffCheckReport,
  policy: ConclaveEnterprisePolicy,
  runtimeContext?: { llmUrl?: string }
): PolicyEvaluationResult {
  const violations: string[] = [];

  const airGap = checkAirGapLlmUrl(runtimeContext?.llmUrl, policy);
  if (!airGap.allowed && airGap.reason) {
    violations.push(airGap.reason);
  }

  if (policy.failOnProvenBugs !== false && report.provenProductionBugs.length > 0) {
    violations.push(
      `PROVEN_BUGS_BLOCKED: ${report.provenProductionBugs.length} mechanically proven bug(s) found (policy.failOnProvenBugs=true)`
    );
  }

  if (
    typeof policy.minMutationKillRate === 'number' &&
    report.validFaultsEvaluated > 0 &&
    report.effectiveKillScore < policy.minMutationKillRate
  ) {
    violations.push(
      `MIN_KILL_RATE_FAILED: diff kill rate ${(report.effectiveKillScore * 100).toFixed(1)}% < required ${(policy.minMutationKillRate * 100).toFixed(1)}%`
    );
  }

  if (
    typeof policy.maxSurvivingGaps === 'number' &&
    report.provenUncaughtFaults.length > policy.maxSurvivingGaps
  ) {
    violations.push(
      `MAX_SURVIVING_GAPS_EXCEEDED: ${report.provenUncaughtFaults.length} surviving gap(s) > policy max ${policy.maxSurvivingGaps}`
    );
  }

  if (policy.requireCiAttestation && !report.inTotoAttestation) {
    violations.push(
      'ATTESTATION_REQUIRED: CI-only Ed25519 in-toto v1 attestation missing (set CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM + --attest in CI)'
    );
  }

  const passed = violations.length === 0;
  return {
    passed,
    violations,
    summary: passed
      ? 'Conclave Enterprise Policy Gate PASSED (0 violations)'
      : `Conclave Enterprise Policy Gate FAILED (${violations.length} violation(s)): ${violations.join('; ')}`
  };
}

export interface Sarif210Log {
  $schema: string;
  version: '2.1.0';
  runs: Array<{
    tool: {
      driver: {
        name: string;
        informationUri: string;
        version: string;
        rules: Array<{
          id: string;
          shortDescription: { text: string };
          defaultConfiguration: { level: 'error' | 'warning' | 'note' };
        }>;
      };
    };
    results: Array<{
      ruleId: string;
      level: 'error' | 'warning' | 'note';
      message: { text: string };
      locations: Array<{
        physicalLocation: {
          artifactLocation: { uri: string };
          region: { startLine: number };
        };
      }>;
    }>;
  }>;
}

export function renderSarif210(report: AchDiffCheckReport, version = '8.0.0'): Sarif210Log {
  const ruleMap = new Map<string, { id: string; desc: string; level: 'error' | 'warning' | 'note' }>();
  const results: Sarif210Log['runs'][0]['results'] = [];

  for (const bug of report.provenProductionBugs) {
    const ruleId = `conclave/bug/${bug.bugClass || 'proven_bug'}`;
    if (!ruleMap.has(ruleId)) {
      ruleMap.set(ruleId, {
        id: ruleId,
        desc: `Mechanically proven production bug (${bug.bugClass || 'runtime'})`,
        level: 'error'
      });
    }
    results.push({
      ruleId,
      level: 'error',
      message: {
        text: `${bug.title} — ${bug.explanation} [Signature: ${bug.errorSignature}]`
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: bug.filePath.replace(/\\/g, '/') },
            region: { startLine: Math.max(1, bug.line || 1) }
          }
        }
      ]
    });
  }

  for (const gap of report.provenUncaughtFaults) {
    if (!gap.suggestedTestVerified) continue; // Strict Zero-Unverified SARIF Policy
    const ruleId = `conclave/gap/${gap.category || 'mutation_survivor'}`;
    if (!ruleMap.has(ruleId)) {
      ruleMap.set(ruleId, {
        id: ruleId,
        desc: `Verified untested diff branch (${gap.category || 'semantic_gap'})`,
        level: 'warning'
      });
    }
    results.push({
      ruleId,
      level: 'warning',
      message: {
        text: `Untested diff branch proven by surviving mutant: ${gap.description}`
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: gap.filePath.replace(/\\/g, '/') },
            region: { startLine: Math.max(1, gap.line || 1) }
          }
        }
      ]
    });
  }

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Conclave (@conclave/check-diff)',
            informationUri: 'https://github.com/conclave-verify/conclave',
            version,
            rules: Array.from(ruleMap.values()).map((r) => ({
              id: r.id,
              shortDescription: { text: r.desc },
              defaultConfiguration: { level: r.level }
            }))
          }
        },
        results
      }
    ]
  };
}
