/**
 * Ruthless Noise-Budget Ranker & Native GitHub Pull Request Inline Review Exporter (`github-review.ts`).
 *
 * Designed so teams NEVER turn off Conclave due to comment fatigue:
 *   - Strict default noise cap (`maxInlineComments = 3`) prioritized strictly by mechanical proof strength:
 *       1. `PROVEN_PRODUCTION_BUG` with `VERIFIED_FIX` (1-click GitHub ` ```suggestion ` button!)
 *       2. `PROVEN_PRODUCTION_BUG` (Differential PR Regression > Active Crash > Invariant Probe)
 *       3. High-severity `VERIFIED_KILLS_MUTANT` gaps (1-click verified regression test)
 *       4. High-severity unverified test gaps (suppressed on clean PRs if budget is filled)
 *   - Outputs exact JSON ready for GitHub's `POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews` API.
 */

import type { AchUsageMetrics, EvaluatedAchFault } from './ach-engine.js';
import type { ProvenProductionBug } from './bug-triage.js';

export interface GitHubInlineReviewComment {
  path: string;
  line: number;
  side: 'RIGHT';
  body: string;
  kind: 'PROVEN_PRODUCTION_BUG' | 'VERIFIED_TEST_GAP';
  hasVerifiedFix: boolean;
}

export interface GitHubPullReviewPayload {
  event: 'COMMENT';
  body: string;
  comments: GitHubInlineReviewComment[];
  suppressedLowPriorityCount: number;
  suppressedUnverifiedCount: number;
  /** Always-on ROI artifact for GitHub Actions `$GITHUB_STEP_SUMMARY` / Check Runs (zero PR comment spam!) */
  checkRunSummary: string;
}

function rankBug(b: ProvenProductionBug): number {
  const fixBonus = b.verifiedFix ? 200 : 0;
  const diffBonus = b.source === 'differential_jittest' ? 100 : b.source === 'deterministic_probe' ? 80 : 60;
  return fixBonus + diffBonus;
}

function rankGap(f: EvaluatedAchFault): number {
  const verBonus = f.suggestedTestVerified ? 50 : 0;
  const sevBonus = f.severity === 'high' ? 20 : f.severity === 'medium' ? 10 : 0;
  const srcBonus =
    f.source === 'differential_jittest' ? 25 : f.source === 'llm_ach' ? 15 : f.source === 'builtin_semantic' ? 10 : 5;
  return verBonus + sevBonus + srcBonus;
}

export function buildGitHubPullReviewPayload(input: {
  provenProductionBugs: ProvenProductionBug[];
  provenUncaughtFaults: EvaluatedAchFault[];
  testRunnerLabel: string;
  totalDurationMs: number;
  maxInlineComments?: number;
  targetFilesCount?: number;
  validFaultsEvaluated?: number;
  killedCount?: number;
  effectiveKillScore?: number;
  usageMetrics?: AchUsageMetrics;
}): GitHubPullReviewPayload {
  const maxComments = Math.max(1, input.maxInlineComments ?? 3);
  const comments: GitHubInlineReviewComment[] = [];

  const sortedBugs = [...input.provenProductionBugs].sort((a, b) => rankBug(b) - rankBug(a) || a.line - b.line);
  // Strict zero-unverified inline policy: NEVER post an inline comment for a gap whose generated test
  // failed verification (`DID_NOT_KILL_MUTANT` or `FAILED_ON_ORIGINAL`).
  let suppressedUnverifiedCount = 0;
  const sortedGaps = [...input.provenUncaughtFaults]
    .filter((f) => {
      if (
        f.suggestedTestVerificationStatus === 'DID_NOT_KILL_MUTANT' ||
        f.suggestedTestVerificationStatus === 'FAILED_ON_ORIGINAL'
      ) {
        suppressedUnverifiedCount++;
        return false;
      }
      return Boolean(f.suggestedTestVerified) || f.severity === 'high';
    })
    .sort((a, b) => rankGap(b) - rankGap(a) || a.line - b.line);

  const usedLines = new Set<string>();

  for (const bug of sortedBugs) {
    if (comments.length >= maxComments) break;
    const locKey = `${bug.filePath}:${bug.line}`;
    usedLines.add(locKey);
    const lang = bug.reproLanguage === 'python' ? 'python' : 'ts';
    const bodyLines = [
      `### Conclave: **PROVEN PRODUCTION BUG** (\`${bug.failureKind}\`)`,
      '',
      `**${bug.title}**`,
      '',
      bug.explanation,
      '',
      `**Observed failure on unmodified PR code:** \`${bug.errorSignature}\``,
      '',
      '<details><summary>Minimal executable reproduction (verified in isolated sandbox)</summary>',
      '',
      `\`\`\`${lang}`,
      bug.reproCode.trim(),
      '```',
      '</details>'
    ];
    if (bug.verifiedFix) {
      bodyLines.push(
        '',
        `### **VERIFIED 1-CLICK FIX** *(repro PASSES + \`${input.testRunnerLabel}\` PASSES 100%)*`,
        '',
        bug.verifiedFix.rationale,
        '',
        bug.verifiedFix.githubSuggestionBlock
      );
    }
    comments.push({
      path: bug.filePath,
      line: Math.max(1, bug.line),
      side: 'RIGHT',
      body: bodyLines.join('\n'),
      kind: 'PROVEN_PRODUCTION_BUG',
      hasVerifiedFix: Boolean(bug.verifiedFix)
    });
  }

  for (const gap of sortedGaps) {
    if (comments.length >= maxComments) break;
    const locKey = `${gap.filePath}:${gap.line}`;
    if (usedLines.has(locKey)) continue;
    usedLines.add(locKey);
    const lang = gap.filePath.endsWith('.py') ? 'python' : 'ts';
    const bodyLines = [
      `### Conclave: **PROVEN UNTESTED EDGE CASE**${gap.suggestedTestVerified ? ' · **VERIFIED 1-CLICK TEST**' : ''}`,
      '',
      `${gap.description}`,
      '',
      `> Mechanically verified: injecting this fault kept \`${input.testRunnerLabel}\` green (\`exit 0\`).`,
      '',
      '```diff',
      ...gap.originalSnippet.split(/\r?\n/).map((l) => `- ${l}`),
      ...gap.mutatedSnippet.split(/\r?\n/).map((l) => `+ ${l}`),
      '```'
    ];
    if (gap.suggestedTestVerified && gap.suggestedTestCode) {
      bodyLines.push(
        '',
        '**Verified Regression Test** *(mechanically verified: PASS on PR, FAIL on injected bug)*:',
        `\`\`\`${lang}`,
        gap.suggestedTestCode.trim(),
        '```'
      );
    } else if (gap.suggestedTest) {
      bodyLines.push('', `**Suggested test:** ${gap.suggestedTest}`);
    }
    comments.push({
      path: gap.filePath,
      line: Math.max(1, gap.line),
      side: 'RIGHT',
      body: bodyLines.join('\n'),
      kind: 'VERIFIED_TEST_GAP',
      hasVerifiedFix: false
    });
  }

  const totalEligible = sortedBugs.length + sortedGaps.length;
  const suppressedLowPriorityCount = Math.max(0, totalEligible - comments.length);

  const summaryHeader =
    input.provenProductionBugs.length > 0
      ? `Conclave mechanically reproduced **${input.provenProductionBugs.length} production bug(s)** on unmodified PR code (${input.provenProductionBugs.filter((b) => b.verifiedFix).length} with verified 1-click fixes).`
      : comments.length > 0
        ? `Conclave found **${comments.length} high-signal untested edge case(s)** where \`${input.testRunnerLabel}\` stayed green under fault injection.`
        : `Conclave verified this PR in ${(input.totalDurationMs / 1000).toFixed(1)}s: **0 proven bugs, 0 high-signal blind spots.**`;

  const verifiedFixCount = input.provenProductionBugs.filter((b) => Boolean(b.verifiedFix)).length;
  const verifiedTestCount = input.provenUncaughtFaults.filter((f) => Boolean(f.suggestedTestVerified)).length;
  const u = input.usageMetrics;
  const costLabel =
    u && u.llmCallsCount > 0
      ? `$${u.estimatedUsdCost.toFixed(4)} (${u.totalTokens} tok, ${u.llmCallsCount} LLM call${u.llmCallsCount === 1 ? '' : 's'}, ${u.tokenSource})`
      : '$0.0000 (zero-LLM)';
  const timingLabel = u
    ? `${(input.totalDurationMs / 1000).toFixed(1)}s total (base ${(u.baselineMs / 1000).toFixed(1)}s · mut ${(u.mutantExecMs / 1000).toFixed(1)}s · llm ${(u.llmMs / 1000).toFixed(1)}s · verify ${(u.verificationMs / 1000).toFixed(1)}s)`
    : `${(input.totalDurationMs / 1000).toFixed(1)}s`;

  const checkRunSummary = [
    '### Conclave PR Verification Summary (Check Run ROI Ledger)',
    '',
    '| Files Checked | Faults Killed | Proven Bugs | Verified 1-Click Fixes | Verified 1-Click Tests | Inline Comments | Estimated Cost | Wall Time |',
    '| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |',
    `| \`${input.targetFilesCount ?? 0}\` | \`${input.killedCount ?? 0}/${input.validFaultsEvaluated ?? 0}\` (${(((input.effectiveKillScore ?? 1) * 100)).toFixed(0)}%) | **${input.provenProductionBugs.length}** | **${verifiedFixCount}** | **${verifiedTestCount}** | \`${comments.length}\` *(suppressed: ${suppressedLowPriorityCount} budget, ${suppressedUnverifiedCount} unverified)* | \`${costLabel}\` | ${timingLabel} |`
  ].join('\n');

  return {
    event: 'COMMENT',
    body: `${summaryHeader}${suppressedLowPriorityCount > 0 ? ` *(${suppressedLowPriorityCount} lower-priority item(s) suppressed by noise budget.)*` : ''}`,
    comments,
    suppressedLowPriorityCount,
    suppressedUnverifiedCount,
    checkRunSummary
  };
}
