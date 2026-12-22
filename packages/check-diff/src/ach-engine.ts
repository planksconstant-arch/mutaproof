/**
 * Conclave Open-Source ACH ("Verify, Don't Opine") —
 * Hybrid Semantic + AST Diff-Scoped Fault-Injection Engine (`ach-engine.ts`).
 *
 * Core capabilities:
 *   1. Reusable Shadow-Mirror Worker Pool (`O(workers)` copies) + Warm Single-Process Runners
 *      for BOTH Python (`pytest` in-memory, ~92ms/fault) AND TypeScript (`vitest` `vmThreads`, ~300ms/fault).
 *   2. 10 Built-In Offline Behavioral Fault Classes (TS, Python, Go, Rust) + Diff-Scoped AST Mutants
 *      + Pluggable LLM ACH Proposers (OpenAI / OpenRouter / Ollama / local `agy`).
 *   3. Syntax pre-flight guard + Deterministic/LLM equivalence triage + Overlapping-fault deduplication.
 *   4. 2-Phase Mechanically Verified Regression Tests (`VERIFIED_KILLS_MUTANT`: PASS on PR, FAIL on bug)
 *      + Safe `--apply-tests` auto-patching with automatic regression rollback.
 *   5. Mechanically Verified Latent Production-Bug Detector (`PROVEN_PRODUCTION_BUG` on unmodified code).
 *   6. Strict CI-Only Ed25519 `in-toto` Statement v1 Attestations (no fake same-host signing).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import ts from 'typescript';
import {
  discoverPythonToolchain,
  extractDiffScopedMutantsWithFilter,
  normalizePath,
  parseUnifiedDiffChangedLines,
  type ProjectMutantSite
} from './ast-mutators.js';
import {
  finalizeBaselineCoverageSession,
  isMutantOnUncoveredDiffBranch,
  prepareBaselineCoverageSession,
  type DiffCoverageMap
} from './coverage-oracle.js';
import {
  signAchInTotoAttestation,
  verifyAchInTotoAttestation,
  type AchInTotoAttestation,
  type SignAttestationOptions
} from './attestation.js';
import {
  executeAndVerifyBugReproDetailed,
  extractEnclosingFunctionContext,
  synthesizeDeterministicBugProbes,
  type BugCandidateRepro,
  type BugReproProposer,
  type ProvenProductionBug
} from './bug-triage.js';
import {
  verifyProposedBugFix,
  type BugFixProposer,
  type ProposedBugFix,
  type VerifiedBugFix
} from './fix-verifier.js';
import { runSpecContractOracle } from './spec-contract-oracle.js';
import {
  runFullstackBrowserDifferentialSandbox,
  runLiveSqlMigrationSandbox
} from './fullstack-e2e-sandbox.js';
import {
  buildGitHubPullReviewPayload,
  type GitHubPullReviewPayload
} from './github-review.js';
import { analyzeAstModuloRefactor } from './hunk-revert-oracle.js';
import { runActiveFuzzerAndDifferentialJiTTestsDetailed } from './jittest-fuzzer.js';
import { buildCrossFileContextPack } from './repo-context.js';
import {
  runInfraAndMigrationContractGate,
  runStatefulHttpDifferentialProbe
} from './stateful-infra-probe.js';
import {
  autoDetectTestRunner,
  injectFailFastTestArgs,
  parseJestRunnerConfig,
  parsePytestRunnerConfig,
  parseVitestRunnerConfig,
  runTestInDir,
  runWarmJestBatch,
  runWarmPythonPytestBatch,
  runWarmVitestBatch
} from './warm-runners.js';

export { signAchInTotoAttestation, verifyAchInTotoAttestation };
export type {
  AchInTotoAttestation,
  BugCandidateRepro,
  BugFixProposer,
  BugReproProposer,
  GitHubPullReviewPayload,
  ProposedBugFix,
  ProvenProductionBug,
  VerifiedBugFix
};

const execFileAsync = promisify(execFile);

export type AchFaultCategory =
  | 'missing_guard'
  | 'identity_or_copy'
  | 'exception_or_error_path'
  | 'sanitization_bypass'
  | 'auth_or_crypto_bypass'
  | 'regex_anchor_bypass'
  | 'clamp_or_limit_bypass'
  | 'async_await_drop'
  | 'boundary_or_condition'
  | 'return_value_corruption'
  | 'ordering_or_dedup'
  | 'differential_behavior_drift'
  | 'domain_semantic'
  | 'syntactic_ast';

export type AchFaultSeverity = 'high' | 'medium' | 'low';

export interface ProposedSemanticFault {
  id: string;
  filePath: string;
  line: number;
  category: AchFaultCategory;
  severity: AchFaultSeverity;
  originalSnippet: string;
  mutatedSnippet: string;
  startOffset?: number;
  endOffset?: number;
  rawOriginalToken?: string;
  rawMutatedToken?: string;
  description: string;
  suggestedTest?: string;
  suggestedTestCode?: string;
  source: 'llm_ach' | 'builtin_semantic' | 'syntactic_ast' | 'differential_jittest';
}

export interface EvaluatedAchFault extends ProposedSemanticFault {
  status: 'KILLED' | 'SURVIVED' | 'TIMEOUT' | 'INVALID_SYNTAX' | 'APPLY_FAILED';
  durationMs: number;
  equivalenceVerdict: 'REAL_GAP' | 'EQUIVALENT_OR_COSMETIC' | 'NOT_APPLICABLE';
  equivalenceReason?: string;
  suggestedTestVerified?: boolean;
  suggestedTestVerificationStatus?:
    | 'VERIFIED_KILLS_MUTANT'
    | 'FAILED_ON_ORIGINAL'
    | 'DID_NOT_KILL_MUTANT'
    | 'NOT_ATTEMPTED';
}

export interface SemanticFaultProposerInput {
  projectRoot: string;
  unifiedDiff: string;
  changedFilesContent: Record<string, string>;
  prIntent?: string;
  /** Compact cross-file imported contracts & call-sites from repo-context.ts */
  crossFileContext?: string;
  maxFaults: number;
}

export type SemanticFaultProposer = (
  input: SemanticFaultProposerInput
) => Promise<ProposedSemanticFault[]>;

export interface EquivalenceJudgeInput {
  fault: ProposedSemanticFault;
  surroundingContext: string;
  prIntent?: string;
}

export type EquivalenceJudge = (
  input: EquivalenceJudgeInput
) => Promise<{ isEquivalentOrCosmetic: boolean; reason: string }>;

export type DetectedTestRunnerKind =
  | 'vitest'
  | 'jest'
  | 'node-test'
  | 'tape'
  | 'mocha'
  | 'pytest'
  | 'go-test'
  | 'cargo-test';

export interface SurvivorTriageItem {
  faultId: string;
  filePath: string;
  line: number;
  category: string;
  description: string;
  originalSnippet: string;
  mutatedSnippet: string;
  functionSnippet: string;
}

export interface SurvivorTriageInput {
  projectRoot: string;
  testRunnerKind: DetectedTestRunnerKind;
  isCommonJsRepo?: boolean;
  suggestedTestDir: string;
  testStyleExcerpt?: string;
  unifiedDiff: string;
  prIntent?: string;
  crossFileContext?: string;
  survivors: SurvivorTriageItem[];
  prDiffHunks: Array<{ filePath: string; line: number; functionSnippet: string }>;
  /** Optional 1-turn self-repair feedback keyed by faultId when attempt 1 failed verification */
  previousTestFeedback?: Record<string, string>;
}

export interface SurvivorTriageResult {
  byFaultId: Record<
    string,
    {
      isEquivalentOrCosmetic: boolean;
      reason: string;
      suggestedTestCode?: string;
    }
  >;
  latentBugs: BugCandidateRepro[];
}

export type SurvivorTriageProposer = (input: SurvivorTriageInput) => Promise<SurvivorTriageResult>;

export interface AchDiffCheckOptions {
  projectRoot: string;
  diffBaseRef?: string;
  targetFiles?: string[];
  /** Optional explicit changed line numbers per relative file path (overrides git diff line scoping) */
  changedLinesByFile?: Record<string, Set<number>>;
  prIntent?: string;
  testBinary?: string;
  testArgs?: string[];
  testEnv?: Record<string, string>;
  includeSyntacticAst?: boolean;
  includeBuiltinSemantic?: boolean;
  llmProposer?: SemanticFaultProposer;
  equivalenceJudge?: EquivalenceJudge;
  /** Single-shot batched triage: classifies equivalence + synthesizes idiomatic tests for ALL surviving gaps + hunts PR-diff bugs in ONE LLM call */
  survivorTriageProposer?: SurvivorTriageProposer;
  /** When true, always run upfront `llmProposer` even if built-in + AST already generated candidates (default: false when `survivorTriageProposer` is set) */
  deepLlmProposer?: boolean;
  /** Optional LLM bug-repro proposer run on surviving under-tested branches (verified mechanically on unmodified code!) */
  bugReproProposer?: BugReproProposer;
  /** Optional LLM or programmatic fix proposer for proven bugs (mechanically verified: repro PASSES + repo tests PASS!) */
  fixProposer?: BugFixProposer;
  /** Run deterministic + LLM latent production-bug repro verification on diff & surviving branches (default: true) */
  detectLatentBugs?: boolean;
  /** Run active type-aware edge-case fuzzer + Differential Dodgy-Diff JiTTests (default: true) */
  enableActiveFuzzer?: boolean;
  /** Strict noise-budget cap for inline GitHub PR review comments (default: 3) */
  maxInlineComments?: number;
  maxSemanticFaults?: number;
  maxAstMutants?: number;
  minKillScoreThreshold?: number;
  advisory?: boolean;
  concurrency?: number;
  perMutantTimeoutMs?: number;
  /** Optional adaptive wall-clock budget (ms) for mutant evaluation on slow test suites */
  timeBudgetMs?: number;
  /** Optional local E2E / Playwright / Cypress smoke command run at baseline and during fix verification */
  e2eCmd?: string;
  /** Optional full-stack app start command (receives PORT env var) for differential headless Chrome CDP E2E verification */
  appCmd?: string;
  /** Optional auxiliary microservice start commands booted before `--app-cmd` (exposes SERVICE_PORT / SERVICE_PORT_1..N) */
  serviceCmds?: string[];
  /** Optional routes to drive in the full-stack headless browser sandbox (default: ['/']) */
  appRoutes?: string[];
  /** Optional HTTP auth header (`Authorization: Bearer ...` or `Cookie: session=...`) injected into CDP requests */
  appAuthHeader?: string;
  /** Optional real PostgreSQL connection URL (or Docker container name) for live raw-DDL migration execution */
  pgUrl?: string;
  pgContainer?: string;
  /** Coverage-Guided AMHR mode: 'auto' (default, defensive-fallback aware), 'coverage', or 'strict' (v11.0 pure AMHR dominance) */
  coverageMode?: 'auto' | 'coverage' | 'strict';
  failFastMutantTests?: boolean;
  verifySuggestedTests?: boolean;
  /** Enable warm single-process Python pytest runner (default: true) */
  warmPythonRunner?: boolean;
  /** Enable warm single-process Vitest vmThreads runner (default: true) */
  warmVitestRunner?: boolean;
  /** Enable warm single-process Jest runner (default: true) */
  warmJestRunner?: boolean;
  /** Automatically write VERIFIED_KILLS_MUTANT regression tests into workspace with auto-rollback on regression */
  applyVerifiedTests?: boolean;
  /** Emit CI-only Ed25519 in-toto Statement v1 JSON (requires CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM + CI env) */
  emitInTotoAttestation?: boolean | string;
  attestationOptions?: SignAttestationOptions;
}

export interface AchUsageMetrics {
  llmCallsCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** 'api_usage' when server returned exact token counts, 'estimated_chars' for local/CLI models, 'none' for zero-LLM runs */
  tokenSource: 'api_usage' | 'estimated_chars' | 'none';
  estimatedUsdCost: number;
  modelsUsed: string[];
  baselineMs: number;
  mutantExecMs: number;
  llmMs: number;
  verificationMs: number;
  /** Count of lower-priority mutants skipped to stay within adaptive `timeBudgetMs` */
  budgetCappedMutantsCount?: number;
}

export interface AchDiffCheckReport {
  engine: 'conclave-ach-hybrid-v2';
  projectRoot: string;
  diffBaseRef: string;
  advisory: boolean;
  testRunnerLabel: string;
  targetFiles: string[];
  baselineTestsPassed: boolean;
  baselineDurationMs: number;
  baselineRecoveredWithNoConftest?: boolean;
  baselineFailureReason?: string;
  reusableWorkersCreated: number;
  usedWarmPythonRunner: boolean;
  usedWarmVitestRunner: boolean;
  usedWarmJestRunner: boolean;
  /** Count of cross-file call-graph symbols resolved for architectural context */
  crossFileSymbolsResolved: number;
  validFaultsEvaluated: number;
  invalidSyntaxDiscardedCount: number;
  equivalentFilteredCount: number;
  duplicatesSuppressedCount: number;
  killedCount: number;
  timeoutCount: number;
  provenUncaughtFaults: EvaluatedAchFault[];
  /** Mechanically verified real bugs reproduced on UNMODIFIED repository code */
  provenProductionBugs: ProvenProductionBug[];
  /** Number of proven production bugs accompanied by a mechanically verified 1-click fix */
  verifiedFixesCount: number;
  /** Native GitHub Pull Request inline review payload (noise-budget capped, with 1-click suggestion blocks) */
  githubReview: GitHubPullReviewPayload;
  appliedTestsFilePath?: string;
  verifiedRegressionTestsCount: number;
  effectiveKillScore: number;
  minKillScoreThreshold: number;
  passedGate: boolean;
  exitSuccess: boolean;
  breakdownBySource: {
    llmAch: { evaluated: number; killed: number; provenSurvivors: number };
    builtinSemantic: { evaluated: number; killed: number; provenSurvivors: number };
    syntacticAst: { evaluated: number; killed: number; provenSurvivors: number };
  };
  allEvaluatedFaults: EvaluatedAchFault[];
  usageMetrics: AchUsageMetrics;
  inTotoAttestation?: AchInTotoAttestation;
  inTotoAttestationPath?: string;
  markdownComment: string;
  proofSha256: string;
  totalDurationMs: number;
}

// ============================================================================
// 1. 10 BUILT-IN OFFLINE BEHAVIORAL FAULT CLASSES (TS, PYTHON, GO, RUST)
// ============================================================================

export function extractBuiltinSemanticFaults(
  filePath: string,
  content: string,
  changedLines?: Set<number>,
  maxFaults = 8
): ProposedSemanticFault[] {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const faults: ProposedSemanticFault[] = [];
  const isPy = filePath.endsWith('.py');
  const isTsJs = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(filePath);
  const isGo = filePath.endsWith('.go');
  const isRust = filePath.endsWith('.rs');
  let seq = 0;

  const lineInScope = (lineNo: number): boolean => !changedLines || changedLines.size === 0 || changedLines.has(lineNo);

  const pushFault = (
    lineNo: number,
    category: AchFaultCategory,
    severity: AchFaultSeverity,
    originalSnippet: string,
    mutatedSnippet: string,
    description: string,
    suggestedTest: string
  ): void => {
    if (faults.length >= maxFaults) return;
    if (originalSnippet === mutatedSnippet) return;
    if (!content.includes(originalSnippet)) return;
    if (faults.some((f) => f.line === lineNo && f.mutatedSnippet === mutatedSnippet)) return;
    seq++;
    faults.push({
      id: `sem_builtin_${seq}`,
      filePath,
      line: lineNo,
      category,
      severity,
      originalSnippet,
      mutatedSnippet,
      description,
      suggestedTest,
      source: 'builtin_semantic'
    });
  };

  for (let i = 0; i < lines.length && faults.length < maxFaults; i++) {
    const lineNo = i + 1;
    if (!lineInScope(lineNo)) continue;
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
    if (/conclave-no-mutate/i.test(rawLine)) continue;

    // 1. Python identity / singleton copy & pickle (`__copy__`, `__deepcopy__`, `__reduce__`, `__reduce_ex__`)
    if (isPy && /^def\s+__(?:copy|deepcopy)__\s*\(/.test(trimmed)) {
      const nextLine = lines[i + 1];
      if (nextLine && /^\s+return\s+self\b/.test(nextLine)) {
        const block = `${rawLine}${eol}${nextLine}`;
        const indent = /^(\s+)/.exec(nextLine)?.[1] ?? '        ';
        const mutated = `${rawLine}${eol}${indent}return object.__new__(type(self))`;
        pushFault(
          lineNo + 1,
          'identity_or_copy',
          'high',
          block,
          mutated,
          `Corrupts ${trimmed.split('(')[0]} to return a fresh instance instead of preserving singleton identity (\`self\`).`,
          `Assert \`copy.copy(obj) is obj\` and \`copy.deepcopy(obj) is obj\`.`
        );
      }
    }

    if (isPy && /^def\s+__reduce(?:_ex)?__\s*\(/.test(trimmed)) {
      const nextLine = lines[i + 1];
      if (nextLine && /^\s+return\s+/.test(nextLine)) {
        const block = `${rawLine}${eol}${nextLine}`;
        const indent = /^(\s+)/.exec(nextLine)?.[1] ?? '        ';
        const mutated = `${rawLine}${eol}${indent}return (object, ())`;
        pushFault(
          lineNo + 1,
          'identity_or_copy',
          'high',
          block,
          mutated,
          `Corrupts \`${trimmed.split('(')[0]}\` pickle reconstruction so unpickled values lose original type/identity.`,
          `Assert \`pickle.loads(pickle.dumps(obj)) is obj\` (or equals original value).`
        );
      }
    }

    // 2. Auth / constant-time signature verification bypass
    const cryptoVerifyMatch = isPy
      ? /\bhmac\.compare_digest\s*\([^)]+\)/.exec(rawLine)
      : isTsJs
        ? /\b(?:crypto\.)?timingSafeEqual\s*\([^)]+\)/.exec(rawLine)
        : null;
    if (cryptoVerifyMatch) {
      const fullCall = cryptoVerifyMatch[0]!;
      const replacement = isPy ? 'True' : 'true';
      pushFault(
        lineNo,
        'auth_or_crypto_bypass',
        'high',
        rawLine,
        rawLine.replace(fullCall, replacement),
        `Bypasses constant-time cryptographic comparison \`${fullCall}\` to unconditionally succeed.`,
        `Add a negative test supplying a tampered digest/signature and assert verification returns false.`
      );
    }

    // 3. Exception / error path suppression
    if (isPy && /^raise\s+[A-Za-z_][\w.]*\s*\(/.test(trimmed)) {
      const indent = /^(\s*)/.exec(rawLine)?.[1] ?? '';
      const prevLine = i > 0 ? lines[i - 1]! : '';
      const snippet = prevLine ? `${prevLine}${eol}${rawLine}` : rawLine;
      const mutated = prevLine ? `${prevLine}${eol}${indent}pass` : `${indent}pass`;
      pushFault(
        lineNo,
        'exception_or_error_path',
        'high',
        snippet,
        mutated,
        `Suppresses \`${trimmed.slice(0, 60)}\` so invalid input silently continues instead of raising.`,
        `Add a \`pytest.raises(...)\` test triggering the error path on line ${lineNo}.`
      );
    }

    if (isTsJs && /^throw\s+new\s+[A-Za-z_][\w]*\s*\(/.test(trimmed)) {
      const indent = /^(\s*)/.exec(rawLine)?.[1] ?? '';
      const prevLine = i > 0 ? lines[i - 1]! : '';
      const snippet = prevLine ? `${prevLine}${eol}${rawLine}` : rawLine;
      const mutated = prevLine
        ? `${prevLine}${eol}${indent}/* fault: suppressed throw */`
        : `${indent}/* fault: suppressed throw */`;
      pushFault(
        lineNo,
        'exception_or_error_path',
        'high',
        snippet,
        mutated,
        `Suppresses \`${trimmed.slice(0, 60)}\` so error handling is bypassed silently.`,
        `Add an \`expect(...).toThrow(...)\` assertion exercising line ${lineNo}.`
      );
    }

    if (isGo && /^if\s+err\s*!=\s*nil\s*\{/.test(trimmed)) {
      pushFault(
        lineNo,
        'exception_or_error_path',
        'high',
        rawLine,
        rawLine.replace(/err\s*!=\s*nil/, 'false /* fault: swallowed err */'),
        `Swallows Go error check \`if err != nil\` at line ${lineNo}.`,
        `Add a unit test forcing an error return and asserting the caller propagates it.`
      );
    }

    if (isRust && /^return\s+Err\s*\(/.test(trimmed)) {
      const indent = /^(\s*)/.exec(rawLine)?.[1] ?? '';
      pushFault(
        lineNo,
        'exception_or_error_path',
        'high',
        rawLine,
        `${indent}/* fault: suppressed Err return */`,
        `Suppresses Rust \`return Err(...)\` guard at line ${lineNo}.`,
        `Add a \`#[test]\` asserting \`.is_err()\` on the failing input path.`
      );
    }

    // 4. Sanitization / escaping / normalization bypass
    const sanitizeMatch = /\b(strip_ansi|escape|html_escape|sanitize|normalize_path|normalizePath)\s*\(([^()]+)\)/.exec(
      rawLine
    );
    if (sanitizeMatch) {
      const fullCall = sanitizeMatch[0]!;
      const fnName = sanitizeMatch[1]!;
      const innerArg = sanitizeMatch[2]!.split(',')[0]!.trim();
      if (innerArg && innerArg !== fullCall) {
        pushFault(
          lineNo,
          'sanitization_bypass',
          'high',
          rawLine,
          rawLine.replace(fullCall, innerArg),
          `Bypasses \`${fnName}(...)\` sanitization and passes raw unescaped input \`${innerArg}\` through.`,
          `Pass hostile/unnormalized input and assert \`${fnName}\` transformed it.`
        );
      }
    }

    // 5. Validation regex anchor removal (`^...$`)
    if ((isTsJs || isPy) && /(?:re\.(?:compile|match|fullmatch|search)|new\s+RegExp|\/\^)/.test(rawLine)) {
      const anchoredTs = /\/(\^[^/]+?\$)\//.exec(rawLine);
      const anchoredPy = /r?["'](\^[^"']+?\$)["']/.exec(rawLine);
      const match = isTsJs ? anchoredTs : anchoredPy;
      if (match && match[1] && match[1].length >= 4) {
        const inner = match[1];
        const unanchored = inner.slice(1, -1);
        pushFault(
          lineNo,
          'regex_anchor_bypass',
          'high',
          rawLine,
          rawLine.replace(inner, unanchored),
          `Strips start/end anchors (\`^...$\`) from validation regex so partial/smuggled payloads pass validation.`,
          `Test an invalid payload containing a valid substring plus leading/trailing junk and assert rejection.`
        );
      }
    }

    // 6. Clamp / rate-limit / cap bypass
    const clampMatch = isTsJs
      ? /\bMath\.(min|max)\s*\(\s*([A-Za-z_][\w.]*)\s*,\s*([^()]+)\s*\)/.exec(rawLine)
      : isPy
        ? /\b(min|max)\s*\(\s*([A-Za-z_][\w.]*)\s*,\s*([^()]+)\s*\)/.exec(rawLine)
        : null;
    if (clampMatch && !trimmed.startsWith('def ') && !trimmed.startsWith('function ')) {
      const fullExpr = clampMatch[0]!;
      const firstArg = clampMatch[2]!;
      pushFault(
        lineNo,
        'clamp_or_limit_bypass',
        'medium',
        rawLine,
        rawLine.replace(fullExpr, firstArg),
        `Bypasses bound clamp \`${fullExpr}\`, allowing out-of-range values to pass uncapped.`,
        `Add a boundary test exceeding the clamp limit on line ${lineNo} and assert clamping.`
      );
    }

    // 7. Early defensive return / None-guard bypass
    if (isPy && /^if\s+(?:not\s+\w+|\w+\s+is\s+None)\s*:\s*return\b/.test(trimmed)) {
      const indent = /^(\s*)/.exec(rawLine)?.[1] ?? '';
      pushFault(
        lineNo,
        'missing_guard',
        'medium',
        rawLine,
        `${indent}pass  # fault: bypassed None/empty guard`,
        `Removes early defensive guard \`${trimmed.slice(0, 60)}\`.`,
        `Add a test passing \`None\` or empty input to verify the early-return guard on line ${lineNo}.`
      );
    }

    if (isTsJs && /^if\s*\([^)]*(?:===?\s*(?:null|undefined)|!\s*\w+)[^)]*\)\s*return\b/.test(trimmed)) {
      const indent = /^(\s*)/.exec(rawLine)?.[1] ?? '';
      pushFault(
        lineNo,
        'missing_guard',
        'medium',
        rawLine,
        `${indent}/* fault: bypassed null/empty guard */`,
        `Removes early defensive guard \`${trimmed.slice(0, 60)}\`.`,
        `Add a unit test passing \`null\`/\`undefined\`/empty input to exercise line ${lineNo}.`
      );
    }

    // 8. Ordering / deduplication bypass
    const orderMatch = isPy
      ? /\b(dict\.fromkeys|sorted)\s*\(([^(),]+)\)/.exec(rawLine)
      : isTsJs
        ? /\bArray\.from\s*\(\s*new\s+Set\s*\(([^()]+)\)\s*\)/.exec(rawLine)
        : null;
    if (orderMatch) {
      const fullExpr = orderMatch[0]!;
      const inner = (isPy ? orderMatch[2] : orderMatch[1])?.trim() ?? '';
      if (inner) {
        pushFault(
          lineNo,
          'ordering_or_dedup',
          'medium',
          rawLine,
          rawLine.replace(fullExpr, inner),
          `Drops ordering/deduplication wrapper \`${fullExpr}\` so duplicates or unstable ordering leak through.`,
          `Add a test with unsorted or duplicate inputs to verify order/uniqueness preservation at line ${lineNo}.`
        );
      }
    }

    // 9. Async `await` drop
    if ((isTsJs || isPy) && /^\s*await\s+[A-Za-z_][\w.]*\s*\(/.test(rawLine) && !/\breturn\s+await\b/.test(rawLine)) {
      pushFault(
        lineNo,
        'async_await_drop',
        'medium',
        rawLine,
        rawLine.replace(/\bawait\s+/, ''),
        `Drops \`await\` on async side-effecting call at line ${lineNo}, causing fire-and-forget race conditions.`,
        `Assert that the async side-effect completes before the function resolves.`
      );
    }

    // 11. Stateful / Auth / DB transaction & query-filter guard bypass (works on mocked unit tests too)
    if (
      isTsJs &&
      /\bif\s*\(\s*!\s*(?:req\.user|session|ctx\.user|auth|isAdmin|hasPermission|allowed)\b/.test(trimmed)
    ) {
      pushFault(
        lineNo,
        'auth_or_crypto_bypass',
        'high',
        rawLine,
        rawLine.replace(/!\s*(req\.user|session|ctx\.user|auth|isAdmin|hasPermission|allowed)\b/, 'false && !$1'),
        `Bypasses auth/session guard at line ${lineNo}, allowing unauthenticated access.`,
        `Add a unit test verifying unauthenticated/unauthorized calls are rejected at line ${lineNo}.`
      );
    }

    if (
      (isTsJs || isPy) &&
      /\.(?:where|filter|eq|limit)\s*\([^)]+\)/.test(trimmed) &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('#')
    ) {
      const mFilter = /\.(?:where|filter|limit)\s*\([^)]+\)/.exec(rawLine);
      if (mFilter) {
        pushFault(
          lineNo,
          'missing_guard',
          'high',
          rawLine,
          rawLine.replace(mFilter[0], ''),
          `Drops query filter/limit clause \`${mFilter[0]}\` at line ${lineNo}, risking unscoped data reads/writes.`,
          `Assert with a mocked query builder or DB fixture that \`${mFilter[0]}\` is enforced.`
        );
      }
    }

    // 10. Python sentinel/boolean return corruption
    if (isPy && /^return\s+(?:True|False|None|""|''|\[\]|\{\})$/.test(trimmed)) {
      const val = trimmed.slice('return'.length).trim();
      const alt =
        val === 'True'
          ? 'False'
          : val === 'False'
            ? 'True'
            : val === 'None'
              ? '""'
              : val === '""' || val === "''"
                ? '"__mut__"'
                : null;
      if (alt && i > 0) {
        const snippet = `${lines[i - 1]!}${eol}${rawLine}`;
        const mutated = `${lines[i - 1]!}${eol}${rawLine.replace(`return ${val}`, `return ${alt}`)}`;
        pushFault(
          lineNo,
          'return_value_corruption',
          'medium',
          snippet,
          mutated,
          `Corrupts sentinel return value \`return ${val}\` -> \`return ${alt}\` on branch at line ${lineNo}.`,
          `Add a test asserting the exact return value on the branch leading to line ${lineNo}.`
        );
      }
    }
  }

  return faults;
}

// ============================================================================
// 2. LLM ACH PROPOSERS, EQUIVALENCE JUDGES & BUG-REPRO HUNTERS
// ============================================================================

export interface OpenAiCompatibleAchConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs?: number;
}

function extractJsonObject(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Could not parse JSON from ACH LLM response.');
  }
}

function normalizeProposedFaults(parsed: unknown, maxFaults: number): ProposedSemanticFault[] {
  const obj = parsed as { faults?: Array<Partial<ProposedSemanticFault>> };
  const list = Array.isArray(obj?.faults) ? obj.faults : [];
  const out: ProposedSemanticFault[] = [];
  let seq = 0;
  for (const item of list.slice(0, maxFaults)) {
    if (
      typeof item.filePath !== 'string' ||
      typeof item.originalSnippet !== 'string' ||
      typeof item.mutatedSnippet !== 'string' ||
      !item.originalSnippet.trim() ||
      item.originalSnippet === item.mutatedSnippet
    ) {
      continue;
    }
    seq++;
    out.push({
      id: `sem_ach_${seq}`,
      filePath: normalizePath(item.filePath),
      line: typeof item.line === 'number' && item.line > 0 ? Math.floor(item.line) : 1,
      category: (item.category as AchFaultCategory) ?? 'domain_semantic',
      severity: (item.severity as AchFaultSeverity) ?? 'medium',
      originalSnippet: item.originalSnippet,
      mutatedSnippet: item.mutatedSnippet,
      description: String(item.description ?? 'Semantic behavioral fault'),
      suggestedTest: typeof item.suggestedTest === 'string' ? item.suggestedTest : undefined,
      suggestedTestCode:
        typeof item.suggestedTestCode === 'string' && item.suggestedTestCode.trim().length > 10
          ? item.suggestedTestCode
          : undefined,
      source: 'llm_ach'
    });
  }
  return out;
}

function buildAchProposerPrompts(input: SemanticFaultProposerInput): { system: string; user: string } {
  const system = [
    'You are an Automated Behavioral Hardening (ACH) semantic fault-injection engine.',
    'Given a git diff and changed files, propose realistic, high-impact BEHAVIORAL BUGS (semantic mutants) that a developer or AI coding agent could plausibly ship — NOT cosmetic changes, logging edits, or equivalent refactors.',
    'Focus on bugs that syntactic token-flippers miss: broken identity/copy/pickle, missing None/null checks, wrong exception types, bypassed sanitization/validation, subtle edge-case regressions.',
    'For EACH fault, also include a self-contained runnable `suggestedTestCode` (e.g. a complete Python `pytest` test file with imports + `def test_ach_regression(): ...` OR a complete TS `node:test` file) that PASSES on the original code and FAILS if the mutant is injected.',
    'Return STRICT JSON ONLY (no prose, no markdown fences): {"faults":[{"filePath":"...","line":12,"category":"missing_guard|identity_or_copy|exception_or_error_path|sanitization_bypass|auth_or_crypto_bypass|regex_anchor_bypass|clamp_or_limit_bypass|async_await_drop|boundary_or_condition|return_value_corruption|ordering_or_dedup|domain_semantic","severity":"high|medium|low","originalSnippet":"exact verbatim substring from file","mutatedSnippet":"faulty replacement","description":"concise bug impact","suggestedTest":"concise summary","suggestedTestCode":"complete runnable unit test code"}]}'
  ].join('\n');

  const filesSummary = Object.entries(input.changedFilesContent)
    .map(([f, code]) => `--- FILE: ${f} ---\n${code.slice(0, 6000)}`)
    .join('\n\n');

  const user = [
    input.prIntent ? `PR / Commit Intent:\n${input.prIntent}` : '',
    input.crossFileContext ? `${input.crossFileContext}` : '',
    input.unifiedDiff ? `Git Diff:\n${input.unifiedDiff.slice(0, 6000)}` : '',
    `Target Files (snippets):\n${filesSummary}`,
    `Propose up to ${input.maxFaults} realistic semantic faults whose originalSnippet appears VERBATIM once in the target file.`
  ]
    .filter(Boolean)
    .join('\n\n');

  return { system, user };
}

const usageContextStorage = new AsyncLocalStorage<AchUsageMetrics>();

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const m = model.toLowerCase();
  if (/(?:qwen|llama|mistral|codellama|phi|gemma|ollama|local)/.test(m)) {
    return 0;
  }
  // Approximate public list USD per 1M tokens (input / output)
  let inPerM = 0.3;
  let outPerM = 1.2;
  if (m.includes('gpt-4o-mini') || m.includes('gpt-4.1-mini') || m.includes('gpt-5-mini')) {
    inPerM = 0.15;
    outPerM = 0.6;
  } else if (m.includes('gpt-4o') || m.includes('gpt-4.1')) {
    inPerM = 2.5;
    outPerM = 10.0;
  } else if (m.includes('flash') || m.includes('hydrogen')) {
    inPerM = 0.15;
    outPerM = 0.6;
  } else if (m.includes('haiku')) {
    inPerM = 0.8;
    outPerM = 4.0;
  } else if (m.includes('sonnet')) {
    inPerM = 3.0;
    outPerM = 15.0;
  } else if (m.includes('opus')) {
    inPerM = 15.0;
    outPerM = 75.0;
  } else if (m.includes('deepseek')) {
    inPerM = 0.27;
    outPerM = 1.1;
  }
  return Number(((promptTokens * inPerM + completionTokens * outPerM) / 1_000_000).toFixed(6));
}

function recordLlmCallUsage(input: {
  model: string;
  promptTokens: number;
  completionTokens: number;
  source: 'api_usage' | 'estimated_chars';
  durationMs: number;
}): void {
  const store = usageContextStorage.getStore();
  if (!store) return;
  store.llmCallsCount += 1;
  store.promptTokens += input.promptTokens;
  store.completionTokens += input.completionTokens;
  store.totalTokens += input.promptTokens + input.completionTokens;
  store.llmMs = Number((store.llmMs + input.durationMs).toFixed(1));
  if (store.tokenSource === 'none') {
    store.tokenSource = input.source;
  } else if (store.tokenSource === 'api_usage' && input.source === 'estimated_chars') {
    store.tokenSource = 'estimated_chars';
  }
  if (!store.modelsUsed.includes(input.model)) {
    store.modelsUsed.push(input.model);
  }
  store.estimatedUsdCost = Number(
    (store.estimatedUsdCost + estimateCostUsd(input.model, input.promptTokens, input.completionTokens)).toFixed(6)
  );
}

async function callOpenAiCompatibleJson(
  cfg: OpenAiCompatibleAchConfig,
  systemPrompt: string,
  userPrompt: string
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 60_000);
  const t0 = performance.now();
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) {
      throw new Error(`ACH LLM HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content ?? '';
    const hasApiUsage =
      typeof data.usage?.prompt_tokens === 'number' && typeof data.usage?.completion_tokens === 'number';
    const promptTokens = hasApiUsage
      ? data.usage!.prompt_tokens!
      : Math.max(1, Math.ceil((systemPrompt.length + userPrompt.length) / 4));
    const completionTokens = hasApiUsage
      ? data.usage!.completion_tokens!
      : Math.max(1, Math.ceil(text.length / 4));
    recordLlmCallUsage({
      model: cfg.model,
      promptTokens,
      completionTokens,
      source: hasApiUsage ? 'api_usage' : 'estimated_chars',
      durationMs: performance.now() - t0
    });
    return extractJsonObject(text);
  } finally {
    clearTimeout(timer);
  }
}

export function createOpenAiCompatibleAchProposer(cfg: OpenAiCompatibleAchConfig): SemanticFaultProposer {
  return async (input) => {
    const { system, user } = buildAchProposerPrompts(input);
    const parsed = await callOpenAiCompatibleJson(cfg, system, user);
    return normalizeProposedFaults(parsed, input.maxFaults);
  };
}

export function createOpenAiCompatibleEquivalenceJudge(cfg: OpenAiCompatibleAchConfig): EquivalenceJudge {
  return async (input) => {
    const systemPrompt = [
      'You are a strict mutation-testing equivalence classifier.',
      'Decide whether a surviving code mutation is SEMANTICALLY EQUIVALENT or purely cosmetic, OR whether it represents a REAL observable behavioral difference that tests failed to catch.',
      'Return STRICT JSON: {"isEquivalentOrCosmetic": true|false, "reason": "short concrete explanation"}'
    ].join('\n');

    const userPrompt = [
      input.prIntent ? `PR Intent: ${input.prIntent}` : '',
      `File: ${input.fault.filePath}:${input.fault.line}`,
      `Original:\n${input.fault.originalSnippet}`,
      `Mutated:\n${input.fault.mutatedSnippet}`,
      `Context:\n${input.surroundingContext}`
    ]
      .filter(Boolean)
      .join('\n\n');

    const parsed = (await callOpenAiCompatibleJson(cfg, systemPrompt, userPrompt)) as {
      isEquivalentOrCosmetic?: boolean;
      reason?: string;
    };
    return {
      isEquivalentOrCosmetic: Boolean(parsed?.isEquivalentOrCosmetic),
      reason: String(parsed?.reason ?? 'LLM equivalence assessment')
    };
  };
}

export function createOpenAiCompatibleBugReproProposer(cfg: OpenAiCompatibleAchConfig): BugReproProposer {
  return async (input) => {
    const isPy = input.filePath.endsWith('.py');
    const systemPrompt = [
      'You are a ruthless latent-bug verifier. You inspect an UNMODIFIED function that has an under-tested branch.',
      'ONLY if you see a REAL, concrete bug in the UNMODIFIED code (an unhandled crash like TypeError/ValueError/IndexError on valid input, or a clear spec/logic bug like bytes[0] != "<" in Python 3), emit a minimal standalone script that FAILS or raises that unhandled exception on the UNMODIFIED code.',
      'If the unmodified function has no concrete bug, return {"bugs": []}.',
      `Return STRICT JSON: {"bugs": [{"title":"...","bugClass":"...","explanation":"...","reproCode":"complete standalone ${isPy ? 'Python' : 'TypeScript'} script"}]}`
    ].join('\n');

    const userPrompt = [
      input.prIntent ? `Context: ${input.prIntent}` : '',
      input.crossFileContext ? input.crossFileContext : '',
      `File: ${input.filePath}:${input.line}`,
      `Surviving mutant on this branch: ${input.survivingMutantDescription}`,
      `Unmodified enclosing function:\n${input.functionSnippet}`,
      input.previousAttemptError
        ? `Previous repro failed with an import/syntax error — fix imports and retry:\n${input.previousAttemptError}`
        : ''
    ]
      .filter(Boolean)
      .join('\n\n');

    const parsed = (await callOpenAiCompatibleJson(cfg, systemPrompt, userPrompt)) as {
      bugs?: Array<{ title?: string; bugClass?: string; explanation?: string; reproCode?: string }>;
    };
    return (parsed?.bugs ?? [])
      .filter((b) => typeof b.reproCode === 'string' && b.reproCode.trim().length > 10)
      .slice(0, 2)
      .map((b) => ({
        filePath: input.filePath,
        line: input.line,
        title: String(b.title ?? 'Suspected latent bug'),
        bugClass: String(b.bugClass ?? 'latent_logic_bug'),
        explanation: String(b.explanation ?? ''),
        reproLanguage: isPy ? 'python' : 'ts',
        reproCode: b.reproCode!,
        source: 'llm_bug_hunter' as const
      }));
  };
}

export function createOpenAiCompatibleFixProposer(cfg: OpenAiCompatibleAchConfig): BugFixProposer {
  return async (input) => {
    const systemPrompt = [
      'You are a surgical bug-fix engineer. Given a MECHANICALLY PROVEN production bug with its failing reproduction script, produce the minimal, idiomatic patch that fixes the bug without breaking any existing tests.',
      'Return STRICT JSON ONLY: {"originalSnippet":"exact verbatim substring from file","fixedSnippet":"fixed replacement","rationale":"one concise sentence"}'
    ].join('\n');

    const fnCtx = extractEnclosingFunctionContext(input.fileContent, input.bug.line);
    const userPrompt = [
      input.prIntent ? `PR Context: ${input.prIntent}` : '',
      input.crossFileContext ? input.crossFileContext : '',
      `File: ${input.bug.filePath}:${input.bug.line}`,
      `Proven Bug: ${input.bug.title}`,
      `Observed Error: ${input.bug.errorSignature}`,
      `Repro Script:\n${input.bug.reproCode}`,
      `Target Function Context:\n${fnCtx.snippet}`
    ]
      .filter(Boolean)
      .join('\n\n');

    const parsed = (await callOpenAiCompatibleJson(cfg, systemPrompt, userPrompt)) as {
      originalSnippet?: string;
      fixedSnippet?: string;
      rationale?: string;
    };
    if (
      typeof parsed?.originalSnippet !== 'string' ||
      typeof parsed?.fixedSnippet !== 'string' ||
      !parsed.originalSnippet.trim() ||
      parsed.originalSnippet === parsed.fixedSnippet
    ) {
      return null;
    }
    return {
      filePath: input.bug.filePath,
      originalSnippet: parsed.originalSnippet,
      fixedSnippet: parsed.fixedSnippet,
      rationale: String(parsed.rationale ?? 'Minimal verified fix for reproduced bug')
    };
  };
}

function resolveLocalAgyBinary(): string {
  if (process.env.CONCLAVE_AGY_BIN?.trim()) return process.env.CONCLAVE_AGY_BIN.trim();
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    const cand = path.join(localApp, 'agy', 'bin', 'agy.exe');
    if (fsSync.existsSync(cand)) return cand;
    return 'agy.exe';
  }
  return 'agy';
}

function parseAgyTextOrStreamOutput(raw: string): string {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const textParts: string[] = [];
  for (const line of lines) {
    if (line.startsWith('{')) {
      try {
        const evt = JSON.parse(line) as {
          text?: string;
          content?: string;
          result?: string;
          message?: { content?: Array<{ text?: string }> | string };
        };
        if (typeof evt.result === 'string') textParts.push(evt.result);
        else if (typeof evt.text === 'string') textParts.push(evt.text);
        else if (typeof evt.content === 'string') textParts.push(evt.content);
        else if (typeof evt.message?.content === 'string') textParts.push(evt.message.content);
        else if (Array.isArray(evt.message?.content)) {
          for (const block of evt.message.content) {
            if (typeof block.text === 'string') textParts.push(block.text);
          }
        }
      } catch {
        // ignore non-JSON line
      }
    }
  }
  return textParts.length > 0 ? textParts.join('\n') : raw;
}

export function createLocalAgyAchProposer(model = 'gemini-4-hydrogen-low', timeoutMs = 120_000): SemanticFaultProposer {
  return async (input) => {
    const { system, user } = buildAchProposerPrompts(input);
    const fullPrompt = [
      system,
      '',
      user,
      '',
      'IMPORTANT: Do NOT use any tools or edit any files. Reply directly with the raw JSON object only.'
    ].join('\n');
    const agyBin = resolveLocalAgyBinary();
    const timeoutSec = Math.max(30, Math.ceil(timeoutMs / 1000));
    const t0 = performance.now();
    const { stdout } = await execFileAsync(
      agyBin,
      ['-p', fullPrompt, '--sandbox', '--disable-slash-commands', '--output-format', 'text', '--print-timeout', `${timeoutSec}s`, '--model', model],
      { cwd: input.projectRoot, timeout: timeoutMs + 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    const cleanedOut = parseAgyTextOrStreamOutput(stdout);
    recordLlmCallUsage({
      model,
      promptTokens: Math.max(1, Math.ceil(fullPrompt.length / 4)),
      completionTokens: Math.max(1, Math.ceil(cleanedOut.length / 4)),
      source: 'estimated_chars',
      durationMs: performance.now() - t0
    });
    const parsed = extractJsonObject(cleanedOut);
    return normalizeProposedFaults(parsed, input.maxFaults);
  };
}

export function createLocalAgyEquivalenceJudge(model = 'gemini-4-hydrogen-low', timeoutMs = 60_000): EquivalenceJudge {
  return async (input) => {
    const fullPrompt = [
      'You are a strict mutation-testing equivalence classifier.',
      'Decide whether the surviving mutation below is SEMANTICALLY EQUIVALENT or cosmetic, OR a REAL observable behavioral difference that tests missed.',
      'Do NOT use any tools. Reply with STRICT JSON ONLY: {"isEquivalentOrCosmetic": true|false, "reason": "concise explanation"}',
      input.prIntent ? `PR Intent: ${input.prIntent}` : '',
      `File: ${input.fault.filePath}:${input.fault.line}`,
      `Original:\n${input.fault.originalSnippet}`,
      `Mutated:\n${input.fault.mutatedSnippet}`,
      `Context:\n${input.surroundingContext}`
    ]
      .filter(Boolean)
      .join('\n\n');
    const agyBin = resolveLocalAgyBinary();
    const timeoutSec = Math.max(20, Math.ceil(timeoutMs / 1000));
    const t0 = performance.now();
    const { stdout } = await execFileAsync(
      agyBin,
      ['-p', fullPrompt, '--sandbox', '--disable-slash-commands', '--output-format', 'text', '--print-timeout', `${timeoutSec}s`, '--model', model],
      { cwd: os.tmpdir(), timeout: timeoutMs + 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    const cleanedOut = parseAgyTextOrStreamOutput(stdout);
    recordLlmCallUsage({
      model,
      promptTokens: Math.max(1, Math.ceil(fullPrompt.length / 4)),
      completionTokens: Math.max(1, Math.ceil(cleanedOut.length / 4)),
      source: 'estimated_chars',
      durationMs: performance.now() - t0
    });
    const parsed = extractJsonObject(cleanedOut) as {
      isEquivalentOrCosmetic?: boolean;
      reason?: string;
    };
    return {
      isEquivalentOrCosmetic: Boolean(parsed?.isEquivalentOrCosmetic),
      reason: String(parsed?.reason ?? 'Local agy equivalence assessment')
    };
  };
}

export function createLocalAgyBugReproProposer(model = 'gemini-4-hydrogen-low', timeoutMs = 90_000): BugReproProposer {
  return async (input) => {
    const isPy = input.filePath.endsWith('.py');
    const fullPrompt = [
      'You are a ruthless latent-bug verifier inspecting an UNMODIFIED function.',
      'ONLY if there is a concrete, reproducible bug in the UNMODIFIED code (unhandled TypeError/ValueError/IndexError crash or clear logic/spec violation), emit a minimal standalone repro script that FAILS on unmodified code.',
      'If there is no concrete bug, return {"bugs": []}.',
      'Do NOT use any tools or edit any files. Reply with STRICT JSON ONLY:',
      `{"bugs":[{"title":"...","bugClass":"...","explanation":"...","reproCode":"complete standalone ${isPy ? 'Python' : 'TypeScript'} script"}]}`,
      input.prIntent ? `PR Context: ${input.prIntent}` : '',
      `File: ${input.filePath}:${input.line}`,
      `Under-tested branch note: ${input.survivingMutantDescription}`,
      `Unmodified function:\n${input.functionSnippet}`,
      input.previousAttemptError ? `Previous attempt failed with import/syntax error — fix imports:\n${input.previousAttemptError}` : ''
    ]
      .filter(Boolean)
      .join('\n\n');
    const agyBin = resolveLocalAgyBinary();
    const timeoutSec = Math.max(25, Math.ceil(timeoutMs / 1000));
    const t0 = performance.now();
    const { stdout } = await execFileAsync(
      agyBin,
      ['-p', fullPrompt, '--sandbox', '--disable-slash-commands', '--output-format', 'text', '--print-timeout', `${timeoutSec}s`, '--model', model],
      { cwd: os.tmpdir(), timeout: timeoutMs + 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    const cleanedOut = parseAgyTextOrStreamOutput(stdout);
    recordLlmCallUsage({
      model,
      promptTokens: Math.max(1, Math.ceil(fullPrompt.length / 4)),
      completionTokens: Math.max(1, Math.ceil(cleanedOut.length / 4)),
      source: 'estimated_chars',
      durationMs: performance.now() - t0
    });
    const parsed = extractJsonObject(cleanedOut) as {
      bugs?: Array<{ title?: string; bugClass?: string; explanation?: string; reproCode?: string }>;
    };
    return (parsed?.bugs ?? [])
      .filter((b) => typeof b.reproCode === 'string' && b.reproCode.trim().length > 10)
      .slice(0, 2)
      .map((b) => ({
        filePath: input.filePath,
        line: input.line,
        title: String(b.title ?? 'Suspected latent bug'),
        bugClass: String(b.bugClass ?? 'latent_logic_bug'),
        explanation: String(b.explanation ?? ''),
        reproLanguage: isPy ? 'python' : 'ts',
        reproCode: b.reproCode!,
        source: 'llm_bug_hunter' as const
      }));
  };
}

export function createLocalAgyFixProposer(model = 'gemini-4-hydrogen-low', timeoutMs = 90_000): BugFixProposer {
  return async (input) => {
    const fnCtx = extractEnclosingFunctionContext(input.fileContent, input.bug.line);
    const fullPrompt = [
      'You are a surgical bug-fix engineer. Given a MECHANICALLY PROVEN production bug with its failing reproduction script, emit the minimal idiomatic patch that fixes the bug without breaking any existing tests.',
      'Do NOT use any tools or edit any files. Reply with STRICT JSON ONLY:',
      '{"originalSnippet":"exact verbatim substring from file","fixedSnippet":"fixed replacement","rationale":"one concise sentence"}',
      input.prIntent ? `PR Context: ${input.prIntent}` : '',
      `File: ${input.bug.filePath}:${input.bug.line}`,
      `Proven Bug: ${input.bug.title}`,
      `Observed Error: ${input.bug.errorSignature}`,
      `Repro Script:\n${input.bug.reproCode}`,
      `Target Function:\n${fnCtx.snippet}`
    ]
      .filter(Boolean)
      .join('\n\n');
    const agyBin = resolveLocalAgyBinary();
    const timeoutSec = Math.max(25, Math.ceil(timeoutMs / 1000));
    const t0 = performance.now();
    const { stdout } = await execFileAsync(
      agyBin,
      ['-p', fullPrompt, '--sandbox', '--disable-slash-commands', '--output-format', 'text', '--print-timeout', `${timeoutSec}s`, '--model', model],
      { cwd: os.tmpdir(), timeout: timeoutMs + 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    const cleanedOut = parseAgyTextOrStreamOutput(stdout);
    recordLlmCallUsage({
      model,
      promptTokens: Math.max(1, Math.ceil(fullPrompt.length / 4)),
      completionTokens: Math.max(1, Math.ceil(cleanedOut.length / 4)),
      source: 'estimated_chars',
      durationMs: performance.now() - t0
    });
    const parsed = extractJsonObject(cleanedOut) as {
      originalSnippet?: string;
      fixedSnippet?: string;
      rationale?: string;
    };
    if (
      typeof parsed?.originalSnippet !== 'string' ||
      typeof parsed?.fixedSnippet !== 'string' ||
      !parsed.originalSnippet.trim() ||
      parsed.originalSnippet === parsed.fixedSnippet
    ) {
      return null;
    }
    return {
      filePath: input.bug.filePath,
      originalSnippet: parsed.originalSnippet,
      fixedSnippet: parsed.fixedSnippet,
      rationale: String(parsed.rationale ?? 'Minimal verified fix for reproduced bug')
    };
  };
}

function buildSurvivorTriagePrompts(input: SurvivorTriageInput): { system: string; user: string } {
  const isPy = input.testRunnerKind === 'pytest';
  const isGo = input.testRunnerKind === 'go-test';
  const isRust = input.testRunnerKind === 'cargo-test';
  const runnerHint =
    input.testRunnerKind === 'vitest'
      ? `Vitest TypeScript test file placed at "${input.suggestedTestDir}/__conclave_verify.test.ts" (import { describe, it, expect } from 'vitest' and import the target module via relative path from "${input.suggestedTestDir}")`
      : input.testRunnerKind === 'jest'
        ? `Jest TypeScript test file placed at "${input.suggestedTestDir}/__conclave_verify.test.ts" (import the target module via relative path from "${input.suggestedTestDir}")`
        : input.testRunnerKind === 'tape'
          ? `CommonJS tape test file placed at "${input.suggestedTestDir}/__conclave_verify.cjs" (const test = require('tape'); const mod = require('<relative path from ${input.suggestedTestDir}>'); test('...', (t) => { ...; t.end(); });)`
          : input.testRunnerKind === 'mocha'
            ? `${input.isCommonJsRepo ? 'CommonJS' : 'ESM'} Mocha test file placed at "${input.suggestedTestDir}/__conclave_verify.test.${input.isCommonJsRepo ? 'cjs' : 'mjs'}"`
            : input.testRunnerKind === 'pytest'
              ? `pytest Python test file placed at "${input.suggestedTestDir}/test_conclave_ach_verify.py" (def test_...())`
              : input.testRunnerKind === 'go-test'
                ? `Go unit test file placed at "${input.suggestedTestDir}/conclave_verify_test.go" (package <same package>; import "testing"; func TestConclaveVerify(t *testing.T) { ... })`
                : input.testRunnerKind === 'cargo-test'
                  ? `Rust unit test function (#[test] fn test_conclave_verify() { ... })`
                  : input.isCommonJsRepo
                    ? `CommonJS Node.js native test file placed at "${input.suggestedTestDir}/__conclave_verify.test.cjs" (const test = require('node:test'); const assert = require('node:assert/strict'); const mod = require('<relative path from ${input.suggestedTestDir}>');)`
                    : `Node.js native test file placed at "${input.suggestedTestDir}/__conclave_verify.test.ts" (import test from 'node:test'; import assert from 'node:assert/strict'; and import target module via relative path from "${input.suggestedTestDir}")`;

  const system = [
    'You are Conclave — an execution-verified PR catching & zero-homework test synthesis engine.',
    'In ONE single JSON response, perform TWO strict tasks:',
    'TASK 1 (Survivor Triage + Zero-Homework Regression Tests): For each surviving mutation in `survivors`, decide whether it is semantically equivalent/cosmetic (`isEquivalentOrCosmetic: true`) OR a real observable behavioral gap (`isEquivalentOrCosmetic: false`).',
    `For EVERY real gap, write a complete, minimal, self-contained, immediately runnable ${runnerHint} in \`suggestedTestCode\` that PASSES on the UNMODIFIED code and FAILS when \`mutatedSnippet\` replaces \`originalSnippet\`.`,
    'TASK 2 (Catching JiTTest Bug Hunter): Inspect BOTH `survivors` AND `prDiffHunks` for any CONCRETE, REPRODUCIBLE bug in the UNMODIFIED code (unhandled TypeError/RangeError/IndexError/ZeroDivisionError on valid input, or clear logic/regression bug). ONLY emit a `latentBugs` entry if you are highly confident the standalone script will FAIL / raise an unhandled error on UNMODIFIED code; otherwise return `"latentBugs": []`.',
    'Return STRICT JSON ONLY with this exact schema:',
    '{"triage":[{"faultId":"...","isEquivalentOrCosmetic":false,"reason":"one sentence","suggestedTestCode":"complete runnable test file"}],"latentBugs":[{"filePath":"...","line":1,"title":"...","bugClass":"...","explanation":"...","reproCode":"complete standalone script"}]}'
  ].join('\n');

  const survivorsBlock =
    input.survivors.length > 0
      ? input.survivors
          .map(
            (s) =>
              `--- SURVIVOR ${s.faultId} (${s.filePath}:${s.line}, ${s.category}) ---\nDescription: ${s.description}\nOriginal:\n${s.originalSnippet}\nMutated:\n${s.mutatedSnippet}\nEnclosing Function:\n${s.functionSnippet}`
          )
          .join('\n\n')
      : '(none)';

  const hunksBlock =
    input.prDiffHunks.length > 0
      ? input.prDiffHunks
          .map((h) => `--- CHANGED PR HUNK (${h.filePath}:${h.line}) ---\n${h.functionSnippet}`)
          .join('\n\n')
      : '';

  const feedbackBlock =
    input.previousTestFeedback && Object.keys(input.previousTestFeedback).length > 0
      ? `PREVIOUS TEST VERIFICATION FEEDBACK — FIX AND RETRY:\n${Object.entries(input.previousTestFeedback)
          .map(([fid, fb]) => `- ${fid}: ${fb}`)
          .join('\n')}`
      : '';

  const user = [
    input.prIntent ? `PR Intent: ${input.prIntent}` : '',
    input.crossFileContext ? input.crossFileContext : '',
    input.testStyleExcerpt
      ? `Existing Repo Test Style Reference (match these imports & conventions!):\n${input.testStyleExcerpt}`
      : '',
    input.unifiedDiff.trim() ? `Unified PR Diff (truncated):\n${input.unifiedDiff.slice(0, 3500)}` : '',
    `SURVIVING MUTATIONS TO TRIAGE & WRITE VERIFIED TESTS FOR:\n${survivorsBlock}`,
    feedbackBlock,
    hunksBlock ? `CHANGED PR FUNCTIONS TO HUNT FOR UNMODIFIED BUGS:\n${hunksBlock}` : '',
    `Reminder: testRunnerKind=${input.testRunnerKind}, suggestedTestDir=${input.suggestedTestDir}, moduleFormat=${input.isCommonJsRepo ? 'commonjs-require' : 'esm-import'}, language=${isPy ? 'python' : isGo ? 'go' : isRust ? 'rust' : 'ts'}.`
  ]
    .filter(Boolean)
    .join('\n\n');

  return { system, user };
}

function normalizeSurvivorTriageResult(parsed: unknown, input: SurvivorTriageInput): SurvivorTriageResult {
  const obj = parsed as {
    triage?: Array<{
      faultId?: string;
      isEquivalentOrCosmetic?: boolean;
      reason?: string;
      suggestedTestCode?: string;
    }>;
    latentBugs?: Array<{
      filePath?: string;
      line?: number;
      title?: string;
      bugClass?: string;
      explanation?: string;
      reproCode?: string;
    }>;
  };
  const byFaultId: SurvivorTriageResult['byFaultId'] = {};
  for (const item of obj?.triage ?? []) {
    if (!item?.faultId) continue;
    byFaultId[String(item.faultId)] = {
      isEquivalentOrCosmetic: Boolean(item.isEquivalentOrCosmetic),
      reason: String(item.reason ?? 'Batched LLM triage'),
      suggestedTestCode:
        typeof item.suggestedTestCode === 'string' && item.suggestedTestCode.trim().length > 15
          ? item.suggestedTestCode.trim()
          : undefined
    };
  }
  const defaultFile = input.prDiffHunks[0]?.filePath ?? input.survivors[0]?.filePath ?? '';
  const latentBugs: BugCandidateRepro[] = (obj?.latentBugs ?? [])
    .filter((b) => typeof b?.reproCode === 'string' && b.reproCode.trim().length > 10)
    .slice(0, 3)
    .map((b) => {
      const fp = normalizePath(String(b.filePath || defaultFile));
      return {
        filePath: fp,
        line: Number(b.line ?? 1) || 1,
        title: String(b.title ?? 'Suspected PR bug'),
        bugClass: String(b.bugClass ?? 'latent_logic_bug'),
        explanation: String(b.explanation ?? ''),
        reproLanguage: fp.endsWith('.py') ? 'python' : 'ts',
        reproCode: b.reproCode!.trim(),
        source: 'llm_bug_hunter' as const
      };
    });
  return { byFaultId, latentBugs };
}

export function createOpenAiCompatibleSurvivorTriageProposer(
  cfg: OpenAiCompatibleAchConfig
): SurvivorTriageProposer {
  return async (input) => {
    const { system, user } = buildSurvivorTriagePrompts(input);
    const parsed = await callOpenAiCompatibleJson(cfg, system, user);
    return normalizeSurvivorTriageResult(parsed, input);
  };
}

export function createLocalAgySurvivorTriageProposer(
  model = 'gemini-4-hydrogen-low',
  timeoutMs = 75_000
): SurvivorTriageProposer {
  return async (input) => {
    const { system, user } = buildSurvivorTriagePrompts(input);
    const fullPrompt = [
      system,
      '',
      user,
      '',
      'IMPORTANT: Do NOT use any tools or edit any files. Reply directly with the raw JSON object only.'
    ].join('\n');
    const agyBin = resolveLocalAgyBinary();
    const timeoutSec = Math.max(25, Math.ceil(timeoutMs / 1000));
    const t0 = performance.now();
    const { stdout } = await execFileAsync(
      agyBin,
      ['-p', fullPrompt, '--sandbox', '--disable-slash-commands', '--output-format', 'text', '--print-timeout', `${timeoutSec}s`, '--model', model],
      { cwd: os.tmpdir(), timeout: timeoutMs + 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    );
    const cleanedOut = parseAgyTextOrStreamOutput(stdout);
    recordLlmCallUsage({
      model,
      promptTokens: Math.max(1, Math.ceil(fullPrompt.length / 4)),
      completionTokens: Math.max(1, Math.ceil(cleanedOut.length / 4)),
      source: 'estimated_chars',
      durationMs: performance.now() - t0
    });
    const parsed = extractJsonObject(cleanedOut);
    return normalizeSurvivorTriageResult(parsed, input);
  };
}

// ============================================================================
// 3. EQUIVALENCE TRIAGE, SYNTAX PRE-FLIGHT, DEDUP & REUSABLE MIRROR POOL
// ============================================================================

export function classifyDeterministicEquivalence(
  fault: ProposedSemanticFault,
  fileContent: string
): { isEquivalentOrCosmetic: boolean; reason?: string } {
  const lines = fileContent.split(/\r?\n/);
  const lineText = lines[Math.max(0, fault.line - 1)] ?? '';
  const origTok = (fault.rawOriginalToken ?? fault.originalSnippet).trim();
  const mutTok = (fault.rawMutatedToken ?? fault.mutatedSnippet).trim();

  if (
    origTok === '>' &&
    mutTok === '>=' &&
    /if\s*\(?\s*(\w+)\s*>\s*(\w+)\s*\)?\s*(?:\{?\s*)?\2\s*=\s*\1\b/.test(lineText)
  ) {
    return { isEquivalentOrCosmetic: true, reason: 'Equivalent max-update boundary (`x = x` when equal)' };
  }
  if (
    origTok === '<' &&
    mutTok === '<=' &&
    /if\s*\(?\s*(\w+)\s*<\s*(\w+)\s*\)?\s*(?:\{?\s*)?\2\s*=\s*\1\b/.test(lineText)
  ) {
    return { isEquivalentOrCosmetic: true, reason: 'Equivalent min-update boundary (`x = x` when equal)' };
  }
  if (
    /(?:console\.(?:log|debug|info|warn)|logger\.(?:debug|info)|logging\.(?:debug|info)|print\s*\()/i.test(
      fault.originalSnippet
    )
  ) {
    return { isEquivalentOrCosmetic: true, reason: 'Logging/telemetry statement' };
  }

  return { isEquivalentOrCosmetic: false };
}

function checkSyntaxPreflight(filePath: string, mutatedContent: string, pyBin?: string): boolean {
  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(filePath)) {
    const compilerOptions: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext
    };
    if (filePath.endsWith('x')) {
      compilerOptions.jsx = ts.JsxEmit.ReactJSX;
    }
    const out = ts.transpileModule(mutatedContent, {
      fileName: filePath,
      reportDiagnostics: true,
      compilerOptions
    });
    const syntaxErrors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    return syntaxErrors.length === 0;
  }

  if (filePath.endsWith('.py')) {
    const bin = pyBin ?? discoverPythonToolchain().pythonBin ?? 'python';
    const res = spawnSync(bin, ['-c', 'import ast, sys; ast.parse(sys.stdin.read())'], {
      input: mutatedContent,
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true
    });
    return res.status === 0;
  }

  return true;
}

export function deduplicateProvenFaults(faults: EvaluatedAchFault[]): {
  deduplicated: EvaluatedAchFault[];
  suppressedCount: number;
} {
  const rank = (f: EvaluatedAchFault): number => {
    const verifiedBonus = f.suggestedTestVerified ? 100 : 0;
    const srcBonus = f.source === 'llm_ach' ? 30 : f.source === 'builtin_semantic' ? 20 : 10;
    const sevBonus = f.severity === 'high' ? 3 : f.severity === 'medium' ? 2 : 1;
    return verifiedBonus + srcBonus + sevBonus;
  };
  const sorted = [...faults].sort((a, b) => rank(b) - rank(a) || a.line - b.line);
  const kept: EvaluatedAchFault[] = [];
  let suppressedCount = 0;

  for (const cand of sorted) {
    const overlaps = kept.some((k) => k.filePath === cand.filePath && Math.abs(k.line - cand.line) <= 2);
    if (overlaps) {
      suppressedCount++;
      continue;
    }
    kept.push(cand);
  }
  return { deduplicated: kept, suppressedCount };
}

interface MirrorWorker {
  dir: string;
  junctions: string[];
}

function findNearestNodeModules(startDir: string): string | undefined {
  let cur = path.resolve(startDir);
  for (let depth = 0; depth < 5; depth++) {
    const cand = path.join(cur, 'node_modules');
    if (fsSync.existsSync(cand)) return cand;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return undefined;
}

interface SparseMirrorScope {
  /** Ancestor directories we must descend into (e.g. 'packages', 'packages/pkg-42') */
  ancestorDirs: Set<string>;
  /** Directories whose subtrees must be writable copies (touched package roots + test dirs) */
  writableRoots: Set<string>;
}

function buildSparseMirrorScope(
  targetFiles: string[],
  detectedTargetedTests: string[],
  suggestedTestDir: string,
  isPyProject: boolean
): SparseMirrorScope {
  const ancestorDirs = new Set<string>();
  const writableRoots = new Set<string>();
  const WORKSPACE_CONTAINERS = new Set([
    'packages',
    'apps',
    'libs',
    'services',
    'crates',
    'modules',
    'plugins',
    'tools',
    'workspaces'
  ]);

  const addPath = (rel: string): void => {
    const norm = normalizePath(rel).replace(/^\.\//, '');
    if (!norm || norm === '.' || norm.startsWith('..')) return;
    const segs = norm.split('/').filter(Boolean);
    if (segs.length === 0) return;
    // Register every directory prefix as an ancestor we descend into
    const dirDepth = segs.length > 1 ? segs.length - 1 : 1;
    for (let i = 1; i <= dirDepth; i++) {
      ancestorDirs.add(segs.slice(0, i).join('/'));
    }
    // Monorepo workspace package root (e.g. packages/auth -> writableRoot 'packages/auth', NOT all of 'packages'!)
    if (WORKSPACE_CONTAINERS.has(segs[0]!) && segs.length >= 2) {
      writableRoots.add(`${segs[0]}/${segs[1]}`);
    } else {
      writableRoots.add(segs[0]!);
    }
  };

  for (const f of targetFiles) addPath(f);
  for (const t of detectedTargetedTests) addPath(t);
  if (suggestedTestDir && suggestedTestDir !== '.') {
    const norm = normalizePath(suggestedTestDir).replace(/^\.\//, '');
    const segs = norm.split('/').filter(Boolean);
    for (let i = 1; i <= segs.length; i++) {
      ancestorDirs.add(segs.slice(0, i).join('/'));
    }
    writableRoots.add(norm);
  }
  const defaults = isPyProject ? ['src', 'tests', 'test'] : ['src', 'lib', 'test', 'tests'];
  for (const d of defaults) {
    ancestorDirs.add(d);
    writableRoots.add(d);
  }
  return { ancestorDirs, writableRoots };
}

function isUnderWritableRoot(relDir: string, writableRoots: Set<string>): boolean {
  if (writableRoots.has(relDir)) return true;
  for (const root of writableRoots) {
    if (relDir.startsWith(`${root}/`)) return true;
  }
  return false;
}

async function copyMirrorWithSafeLinks(
  srcRoot: string,
  dstRoot: string,
  scope?: SparseMirrorScope
): Promise<{ junctions: string[]; symlinkFailed: boolean }> {
  const createdJunctions: string[] = [];
  let symlinkFailed = false;
  const skip = new Set(['.git', 'node_modules', '.conclave', 'coverage', '__pycache__', '.pytest_cache', '.venv', 'venv', '.turbo', '.next']);

  const walk = async (curSrc: string, curDst: string, relPrefix: string): Promise<void> => {
    await fs.mkdir(curDst, { recursive: true });
    const entries = await fs.readdir(curSrc, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.conclave-mirror-')) continue;
      const sPath = path.join(curSrc, e.name);
      const dPath = path.join(curDst, e.name);
      if (e.name === 'node_modules') {
        try {
          await fs.symlink(sPath, dPath, process.platform === 'win32' ? 'junction' : 'dir');
          createdJunctions.push(dPath);
        } catch {
          symlinkFailed = true;
        }
        continue;
      }
      if (skip.has(e.name)) continue;
      if (e.isDirectory()) {
        const relDir = relPrefix ? `${relPrefix}/${e.name}` : e.name;
        // Multi-Depth Zero-Copy Sparse Overlay Mirror for 10,000+ file enterprise monorepos:
        // Junction ANY untouched directory at ANY depth (e.g. packages/pkg-1..pkg-200, apps/other, docs, examples)
        // unless it is an ancestor of a changed/test file or inside a touched workspace package!
        if (
          scope &&
          scope.ancestorDirs.size > 0 &&
          !scope.ancestorDirs.has(relDir) &&
          !isUnderWritableRoot(relDir, scope.writableRoots)
        ) {
          try {
            await fs.symlink(sPath, dPath, process.platform === 'win32' ? 'junction' : 'dir');
            createdJunctions.push(dPath);
            continue;
          } catch {
            // Fall back to copying if junction/symlink isn't permitted
          }
        }
        await walk(sPath, dPath, relDir);
      } else if (e.isFile()) {
        await fs.copyFile(sPath, dPath);
      }
    }
  };
  await walk(srcRoot, dstRoot, '');

  // If projectRoot relies on an ancestor `node_modules` (e.g. monorepo/workspace), link it into mirror root
  if (!fsSync.existsSync(path.join(dstRoot, 'node_modules'))) {
    const ancestorNm = findNearestNodeModules(srcRoot);
    if (ancestorNm) {
      const dstNm = path.join(dstRoot, 'node_modules');
      try {
        await fs.symlink(ancestorNm, dstNm, process.platform === 'win32' ? 'junction' : 'dir');
        createdJunctions.push(dstNm);
      } catch {
        symlinkFailed = true;
      }
    }
  }
  return { junctions: createdJunctions, symlinkFailed };
}

async function createReusableMirrorPool(
  srcRoot: string,
  size: number,
  scope?: SparseMirrorScope
): Promise<MirrorWorker[]> {
  const workers: MirrorWorker[] = [];
  const hasNodeModules = Boolean(findNearestNodeModules(srcRoot));
  let preferLocalMirrorParent = false;

  for (let i = 0; i < size; i++) {
    let dir = preferLocalMirrorParent
      ? await fs.mkdtemp(path.join(srcRoot, `.conclave-mirror-w${i}-`))
      : await fs.mkdtemp(path.join(os.tmpdir(), `conclave-ach-w${i}-`));
    let { junctions, symlinkFailed } = await copyMirrorWithSafeLinks(srcRoot, dir, scope);

    // If JS/TS repo requires node_modules and os.tmpdir() symlink failed (e.g. Windows sandbox cross-drive EPERM),
    // fall back to a same-tree temporary mirror inside srcRoot that inherits ancestor node_modules natively!
    if (hasNodeModules && symlinkFailed && !preferLocalMirrorParent) {
      for (const j of [...junctions].reverse()) {
        await fs.unlink(j).catch(() => undefined);
      }
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      preferLocalMirrorParent = true;
      dir = await fs.mkdtemp(path.join(srcRoot, `.conclave-mirror-w${i}-`));
      const retry = await copyMirrorWithSafeLinks(srcRoot, dir, scope);
      junctions = retry.junctions;
    }
    workers.push({ dir, junctions });
  }
  return workers;
}

async function destroyReusableMirrorPool(workers: MirrorWorker[]): Promise<void> {
  await Promise.all(
    workers.map(async (w) => {
      for (const j of [...w.junctions].reverse()) {
        await fs.unlink(j).catch(() => undefined);
      }
      await fs.rm(w.dir, { recursive: true, force: true }).catch(() => undefined);
    })
  );
}

// ============================================================================
// 4. AUTO-VERIFIED REGRESSION TESTS & SAFE `--apply-tests` WITH ROLLBACK
// ============================================================================

async function extractMatchingTestStyleExcerpt(
  projectRoot: string,
  candidateTestFiles: string[]
): Promise<string | undefined> {
  for (const rel of candidateTestFiles) {
    const abs = path.resolve(projectRoot, rel);
    if (!fsSync.existsSync(abs)) continue;
    try {
      const content = await fs.readFile(abs, 'utf8');
      const head = content.split(/\r?\n/).slice(0, 35).join('\n').slice(0, 1500);
      if (head.trim()) {
        return `// Reference test file: ${normalizePath(rel)}\n${head}`;
      }
    } catch {
      // ignore unreadable file
    }
  }
  return undefined;
}

async function verifySuggestedTestAgainstWorker(input: {
  workerDir: string;
  targetFilePath: string;
  origContent: string;
  mutatedContent: string;
  suggestedTestCode: string;
  pyBin?: string;
  testRunnerKind?: DetectedTestRunnerKind;
  isCommonJsRepo?: boolean;
  suggestedTestDir?: string;
  vitestCliPath?: string;
  jestCliPath?: string;
  mochaCliPath?: string;
  pytestNoConftest?: boolean;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<'VERIFIED_KILLS_MUTANT' | 'FAILED_ON_ORIGINAL' | 'DID_NOT_KILL_MUTANT'> {
  const isPy = input.targetFilePath.endsWith('.py');
  const isGo = input.targetFilePath.endsWith('.go');
  const testDirRel = normalizePath(
    input.suggestedTestDir && input.suggestedTestDir !== '.'
      ? input.suggestedTestDir
      : isPy
        ? 'tests'
        : isGo
          ? path.posix.dirname(input.targetFilePath)
          : 'test'
  );
  const testDirAbs = path.resolve(input.workerDir, testDirRel);
  await fs.mkdir(testDirAbs, { recursive: true });
  const tempFileName = isPy
    ? 'test_conclave_ach_verify.py'
    : isGo
      ? 'conclave_verify_test.go'
      : input.testRunnerKind === 'tape'
        ? '__conclave_verify.cjs'
        : input.testRunnerKind === 'mocha'
          ? `__conclave_verify.test.${input.isCommonJsRepo ? 'cjs' : 'mjs'}`
          : input.isCommonJsRepo && input.testRunnerKind === 'node-test'
            ? '__conclave_verify.test.cjs'
            : '__conclave_verify.test.ts';
  const tempTestRel = testDirRel && testDirRel !== '.' ? `${testDirRel}/${tempFileName}` : tempFileName;
  const tempTestAbs = path.resolve(input.workerDir, tempTestRel);
  const targetAbs = path.resolve(input.workerDir, input.targetFilePath);

  const hasSrc = fsSync.existsSync(path.join(input.workerDir, 'src'));
  const pyRoot = hasSrc ? 'src' : '.';
  let bin: string;
  let args: string[];
  if (isPy) {
    bin = input.pyBin ?? discoverPythonToolchain().pytestPythonBin ?? 'python';
    const pytestFlags = ['-q', '-x', '-o', 'addopts='];
    if (input.pytestNoConftest) pytestFlags.push('--noconftest');
    pytestFlags.push(tempTestRel);
    const hasDjangoTree = fsSync.existsSync(path.join(input.workerDir, 'django', '__init__.py'));
    const djangoBoot = hasDjangoTree
      ? "try:\n import django\n from django.conf import settings\n if not settings.configured:\n  settings.configure(INSTALLED_APPS=['django.contrib.contenttypes','django.contrib.auth'],DATABASES={'default':{'ENGINE':'django.db.backends.sqlite3','NAME':':memory:'}},SECRET_KEY='conclave')\n  django.setup()\nexcept Exception:\n pass\n"
      : '';
    args = [
      '-c',
      `import os, sys, pytest\nsys.path.insert(0, os.path.abspath('.'))\nsys.path.insert(0, os.path.abspath(${JSON.stringify(pyRoot)}))\n${djangoBoot}raise SystemExit(pytest.main(${JSON.stringify(pytestFlags)}))`
    ];
  } else if (isGo) {
    bin = 'go';
    const pkgDir = testDirRel && testDirRel !== '.' ? `./${testDirRel}` : '.';
    args = ['test', '-count=1', '-run', 'TestConclave', pkgDir];
  } else if (input.testRunnerKind === 'vitest' && input.vitestCliPath) {
    bin = process.execPath;
    args = [input.vitestCliPath, 'run', '--bail', '1', '--no-file-parallelism', tempTestRel];
  } else if (input.testRunnerKind === 'jest' && input.jestCliPath) {
    bin = process.execPath;
    args = [input.jestCliPath, '--bail', '--runInBand', '--coverage=false', tempTestRel];
  } else if (input.testRunnerKind === 'tape') {
    bin = process.execPath;
    args = [tempTestRel];
  } else if (input.testRunnerKind === 'mocha' && input.mochaCliPath) {
    bin = process.execPath;
    args = [input.mochaCliPath, '--bail', tempTestRel];
  } else if (input.isCommonJsRepo) {
    bin = process.execPath;
    args = ['--test', tempTestRel];
  } else {
    bin = process.execPath;
    args = ['--experimental-strip-types', '--test', tempTestRel];
  }

  await fs.writeFile(tempTestAbs, input.suggestedTestCode, 'utf8');
  try {
    await fs.writeFile(targetAbs, input.origContent, 'utf8');
    const origRun = await runTestInDir(input.workerDir, bin, args, input.timeoutMs, input.extraEnv);
    if (!origRun.passed) {
      return 'FAILED_ON_ORIGINAL';
    }
    await fs.writeFile(targetAbs, input.mutatedContent, 'utf8');
    const mutRun = await runTestInDir(input.workerDir, bin, args, input.timeoutMs, input.extraEnv);
    return !mutRun.passed ? 'VERIFIED_KILLS_MUTANT' : 'DID_NOT_KILL_MUTANT';
  } finally {
    await fs.writeFile(targetAbs, input.origContent, 'utf8').catch(() => undefined);
    await fs.rm(tempTestAbs, { force: true }).catch(() => undefined);
  }
}

async function applyVerifiedTestsToWorkspace(input: {
  projectRoot: string;
  verifiedFaults: EvaluatedAchFault[];
  testBinary: string;
  testArgs: string[];
  suggestedTestDir?: string;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<string | undefined> {
  const withCode = input.verifiedFaults.filter((f) => f.suggestedTestVerified && f.suggestedTestCode);
  if (withCode.length === 0) return undefined;

  const isPy = withCode[0]!.filePath.endsWith('.py');
  const dirRel = normalizePath(
    input.suggestedTestDir && input.suggestedTestDir !== '.'
      ? input.suggestedTestDir
      : isPy
        ? 'tests'
        : 'test'
  );
  const fileName = isPy ? 'test_conclave_ach_regressions.py' : 'conclave-ach-regressions.test.ts';
  const targetRel = dirRel && dirRel !== '.' ? `${dirRel}/${fileName}` : fileName;
  const targetAbs = path.resolve(input.projectRoot, targetRel);
  await fs.mkdir(path.dirname(targetAbs), { recursive: true });

  const header = isPy
    ? '# Auto-verified regression tests generated by Conclave Open-Source ACH (PASS on PR, FAIL on injected bug)\n\n'
    : '// Auto-verified regression tests generated by Conclave Open-Source ACH (PASS on PR, FAIL on injected bug)\n\n';

  const body = withCode
    .map((f, idx) => {
      const code = f.suggestedTestCode!.trim();
      if (isPy) {
        return `# ${f.filePath}:${f.line} — ${f.description}\n${code.replace(/\bdef\s+test_(\w+)\s*\(/g, `def test_ach_${idx + 1}_$1(`)}`;
      }
      return `// ${f.filePath}:${f.line} — ${f.description}\n${code}`;
    })
    .join('\n\n');

  const existedBefore = fsSync.existsSync(targetAbs);
  const prevContent = existedBefore ? await fs.readFile(targetAbs, 'utf8') : undefined;
  await fs.writeFile(targetAbs, `${header}${body}\n`, 'utf8');

  const checkRes = await runTestInDir(
    input.projectRoot,
    input.testBinary,
    input.testArgs,
    input.timeoutMs * 2,
    input.extraEnv
  );
  if (!checkRes.passed) {
    if (existedBefore && prevContent !== undefined) {
      await fs.writeFile(targetAbs, prevContent, 'utf8');
    } else {
      await fs.rm(targetAbs, { force: true }).catch(() => undefined);
    }
    return undefined;
  }
  return targetRel;
}

// ============================================================================
// 5. MARKDOWN PR COMMENT FORMATTER & MAIN HYBRID ENGINE
// ============================================================================

export function formatAchReportMarkdown(report: AchDiffCheckReport): string {
  const statusBadge = !report.baselineTestsPassed
    ? 'BASELINE TESTS FAILED'
    : report.provenProductionBugs.length > 0
      ? `PROVEN PRODUCTION BUG(S): ${report.provenProductionBugs.length}`
      : report.provenUncaughtFaults.length === 0
        ? 'ALL PROVEN FAULTS CAUGHT'
        : report.advisory
          ? `ADVISORY: ${report.provenUncaughtFaults.length} PROVEN UNCAUGHT FAULT(S)`
          : `BLOCKED: ${report.provenUncaughtFaults.length} PROVEN UNCAUGHT FAULT(S)`;

  const warmNote = report.usedWarmPythonRunner
    ? ', warm in-process pytest'
    : report.usedWarmVitestRunner
      ? ', warm in-memory Vitest vmThreads'
      : report.usedWarmJestRunner
        ? ', warm in-process Jest'
        : '';

  const lines: string[] = [
    `## Conclave Open-Source ACH Diff Check — ${statusBadge}`,
    '',
    `> **Verify, Don't Opine:** Every finding below is **mechanically executed and verified** in an isolated worker mirror — zero unverified LLM opinions.`,
    '',
    '| Metric | Value |',
    '| :--- | :--- |',
    `| **Mode** | \`${report.advisory ? 'advisory (non-blocking)' : 'enforcing gate'}\` |`,
    `| **Test Runner** | \`${report.testRunnerLabel}\` (baseline: ${report.baselineTestsPassed ? 'PASS' : 'FAIL'} in ${(report.baselineDurationMs / 1000).toFixed(1)}s) |`,
    `| **Effective Kill Score** | **${(report.effectiveKillScore * 100).toFixed(1)}%** (\`${report.killedCount + report.timeoutCount}/${Math.max(0, report.validFaultsEvaluated - report.equivalentFilteredCount)}\` non-equivalent faults caught; threshold \`${(report.minKillScoreThreshold * 100).toFixed(0)}%\`) |`,
    `| **Proven Production Bugs** | **${report.provenProductionBugs.length}** *(mechanically reproduced on unmodified code; **${report.verifiedFixesCount}** with verified 1-click fixes)* |`,
    `| **Verified Regression Tests** | **${report.verifiedRegressionTestsCount}** auto-verified *(PASS on PR, FAIL on injected bug)* |`,
    `| **Inline PR Review Budget** | \`${report.githubReview.comments.length}\` high-signal comment(s) surfaced (\`${report.githubReview.suppressedLowPriorityCount}\` budget-capped · \`${report.githubReview.suppressedUnverifiedCount}\` unverified suppressed) |`,
    `| **Noise Filtered** | \`${report.invalidSyntaxDiscardedCount}\` syntax-invalid · \`${report.equivalentFilteredCount}\` equivalent/cosmetic · \`${report.duplicatesSuppressedCount}\` overlapping duplicates collapsed |`,
    `| **Fault Sources** | ACH LLM: \`${report.breakdownBySource.llmAch.killed}/${report.breakdownBySource.llmAch.evaluated}\` · Behavioral: \`${report.breakdownBySource.builtinSemantic.killed}/${report.breakdownBySource.builtinSemantic.evaluated}\` · AST Diff: \`${report.breakdownBySource.syntacticAst.killed}/${report.breakdownBySource.syntacticAst.evaluated}\` |`,
    `| **Estimated LLM Cost** | \`${report.usageMetrics.llmCallsCount > 0 ? `$${report.usageMetrics.estimatedUsdCost.toFixed(4)} (${report.usageMetrics.totalTokens} tok, ${report.usageMetrics.llmCallsCount} call(s), ${report.usageMetrics.tokenSource})` : '$0.0000 (zero-LLM)'}\` |`,
    `| **Speed** | \`${(report.totalDurationMs / 1000).toFixed(1)}s\` total (\`${report.reusableWorkersCreated}\` reusable workers${warmNote}) |`,
    ''
  ];

  if (report.provenProductionBugs.length > 0) {
    lines.push('### Proven Production Bugs (Mechanically Reproduced on Unmodified Code)');
    lines.push('');
    for (const b of report.provenProductionBugs) {
      const lang = b.reproLanguage === 'python' ? 'python' : 'ts';
      lines.push(
        `<details open><summary><b>[PROVEN BUG · ${b.failureKind}]</b> <code>${b.filePath}:${b.line}</code> — ${b.title}${b.verifiedFix ? ' · <b>VERIFIED 1-CLICK FIX</b>' : ''}</summary>`,
        '',
        b.explanation,
        '',
        `**Observed error on unmodified code:** \`${b.errorSignature}\``,
        '',
        `**Minimal Reproduction:**`,
        `\`\`\`${lang}`,
        b.reproCode.trim(),
        '```',
        ...(b.verifiedFix
          ? [
              '',
              `**Verified 1-Click Fix** *(repro PASSES + full repo test suite PASSES 100%)*: ${b.verifiedFix.rationale}`,
              b.verifiedFix.githubSuggestionBlock
            ]
          : []),
        '</details>',
        ''
      );
    }
  }

  if (report.provenUncaughtFaults.length > 0) {
    lines.push('### Proven Uncaught Faults (Tests Stayed Green When These Bugs Were Injected)');
    lines.push('');
    for (const f of report.provenUncaughtFaults.slice(0, 8)) {
      const lang = f.filePath.endsWith('.py') ? 'python' : 'ts';
      lines.push(
        `<details open><summary><b>[${f.severity.toUpperCase()}]</b> <code>${f.filePath}:${f.line}</code> — ${f.description} (<code>${f.category}</code>, <code>${f.source}</code>)${f.suggestedTestVerified ? ' · <b>VERIFIED REGRESSION TEST</b>' : ''}</summary>`,
        '',
        '```diff',
        ...f.originalSnippet.split(/\r?\n/).map((l) => `- ${l}`),
        ...f.mutatedSnippet.split(/\r?\n/).map((l) => `+ ${l}`),
        '```',
        f.suggestedTest ? `**Suggested regression test:** ${f.suggestedTest}` : '',
        ...(f.suggestedTestVerified && f.suggestedTestCode
          ? [
              '',
              '**Verified 1-Click Regression Test** *(mechanically executed: PASS on PR, FAIL on injected bug)*:',
              `\`\`\`${lang}`,
              f.suggestedTestCode.trim(),
              '```'
            ]
          : []),
        '</details>',
        ''
      );
    }
  } else if (report.baselineTestsPassed && report.provenProductionBugs.length === 0) {
    lines.push('No surviving non-equivalent faults or latent bugs detected on this diff.');
  }

  return lines.join('\n');
}

function buildAstCandidate(site: ProjectMutantSite, origContent: string): ProposedSemanticFault {
  const lineText = origContent.split(/\r?\n/)[Math.max(0, site.line - 1)] ?? site.originalText;
  const isBranchDisable = site.operatorKind === 'branch_disable';
  return {
    id: `ast_${site.mutantId}`,
    filePath: site.filePath,
    line: site.line,
    category: isBranchDisable ? 'missing_guard' : 'syntactic_ast',
    severity:
      isBranchDisable || site.operatorKind === 'equality_inversion' || site.operatorKind === 'boolean_flip'
        ? 'high'
        : 'medium',
    originalSnippet: lineText.trim() || site.originalText,
    mutatedSnippet: lineText.trim()
      ? lineText.trim().replace(site.originalText, site.mutatedText)
      : site.mutatedText,
    startOffset: site.startOffset,
    endOffset: site.endOffset,
    rawOriginalToken: site.originalText,
    rawMutatedToken: site.mutatedText,
    description: `AST diff mutation (${site.operatorKind}): \`${site.originalText}\` -> \`${site.mutatedText}\``,
    suggestedTest: `Add a boundary assertion covering line ${site.line} (\`${site.originalText}\` vs \`${site.mutatedText}\`).`,
    source: 'syntactic_ast'
  };
}

export class SemanticAchDiffMutator {
  public async runHybridDiffCheck(options: AchDiffCheckOptions): Promise<AchDiffCheckReport> {
    const usageMetrics: AchUsageMetrics = {
      llmCallsCount: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      tokenSource: 'none',
      estimatedUsdCost: 0,
      modelsUsed: [],
      baselineMs: 0,
      mutantExecMs: 0,
      llmMs: 0,
      verificationMs: 0
    };
    return usageContextStorage.run(usageMetrics, async () => {
    const tStart = performance.now();
    const root = path.resolve(options.projectRoot);
    const diffBaseRef = options.diffBaseRef ?? 'HEAD';
    const advisory = options.advisory ?? true;
    const minKill = options.minKillScoreThreshold ?? 0.75;
    const maxSemantic = options.maxSemanticFaults ?? 6;
    const maxAst = options.maxAstMutants ?? 10;
    const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 2));
    const perMutantTimeoutMs = options.perMutantTimeoutMs ?? 20_000;
    const failFast = options.failFastMutantTests !== false;

    const diffRes = spawnSync('git', ['diff', '-U0', diffBaseRef], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true
    });
    const unifiedDiff = diffRes.status === 0 ? diffRes.stdout : '';
    const changedLinesByFile =
      options.changedLinesByFile ?? parseUnifiedDiffChangedLines(unifiedDiff);

    const targetFiles =
      options.targetFiles && options.targetFiles.length > 0
        ? options.targetFiles.map(normalizePath)
        : Object.keys(changedLinesByFile).filter(
            (f) => !/(?:^|\/)(?:tests?|__tests__|docs)\//i.test(f) && !/\.(?:test|spec)\./i.test(f)
          );

    const changedFilesContent: Record<string, string> = {};
    for (const rel of targetFiles) {
      const abs = path.resolve(root, rel);
      if (fsSync.existsSync(abs)) {
        changedFilesContent[rel] = await fs.readFile(abs, 'utf8');
      }
    }

    let testBinary = options.testBinary;
    let testArgs = options.testArgs ?? [];
    let testRunnerLabel = testBinary ? `${testBinary} ${testArgs.join(' ')}`.trim() : '';
    let extraEnv = options.testEnv;
    let detectedTargetedTests: string[] = [];

    if (!testBinary) {
      const detected = await autoDetectTestRunner(root, targetFiles);
      testBinary = detected.binary;
      testArgs = detected.args;
      testRunnerLabel = detected.label;
      detectedTargetedTests = detected.targetedTestFiles;
      extraEnv = { ...(detected.extraEnv ?? {}), ...(extraEnv ?? {}) };
    } else {
      detectedTargetedTests = testArgs.filter((a) =>
        /(?:\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs)|(?:^|[/\\])test_[^/\\]+\.py|_test\.py)$/i.test(a)
      );
    }

    let mutantTestArgs = failFast ? injectFailFastTestArgs(testBinary, testArgs) : testArgs;

    const isPyProject = targetFiles.some((f) => f.endsWith('.py'));
    const isGoProject = targetFiles.some((f) => f.endsWith('.go'));
    const isRustProject = targetFiles.some((f) => f.endsWith('.rs'));
    if (isRustProject && !extraEnv?.CARGO_TARGET_DIR) {
      extraEnv = { ...(extraEnv ?? {}), CARGO_TARGET_DIR: path.join(root, 'target') };
    }
    const explicitVitestArg = testArgs.find((a) => /(?:^|[/\\])vitest\.mjs$/i.test(a) && fsSync.existsSync(a));
    const explicitJestArg = testArgs.find((a) => /(?:^|[/\\])jest\.js$/i.test(a) && fsSync.existsSync(a));
    const explicitMochaArg = testArgs.find((a) => /(?:^|[/\\])mocha(?:\.js)?$/i.test(a) && fsSync.existsSync(a));
    const vitestCliCand = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
    const jestCliCand = path.join(root, 'node_modules', 'jest', 'bin', 'jest.js');
    const mochaCliCand = path.join(root, 'node_modules', 'mocha', 'bin', 'mocha.js');
    const vitestCliPath = !isPyProject
      ? explicitVitestArg ?? (fsSync.existsSync(vitestCliCand) ? vitestCliCand : undefined)
      : undefined;
    const jestCliPath =
      !isPyProject && !vitestCliPath
        ? explicitJestArg ?? (fsSync.existsSync(jestCliCand) ? jestCliCand : undefined)
        : undefined;
    const mochaCliPath =
      !isPyProject && !vitestCliPath && !jestCliPath
        ? explicitMochaArg ?? (fsSync.existsSync(mochaCliCand) ? mochaCliCand : undefined)
        : undefined;
    let isCommonJsRepo = false;
    let pkgHasTape = false;
    try {
      const pkgJsonPath = path.join(root, 'package.json');
      if (fsSync.existsSync(pkgJsonPath)) {
        const pkg = JSON.parse(fsSync.readFileSync(pkgJsonPath, 'utf8')) as {
          type?: string;
          devDependencies?: Record<string, string>;
          dependencies?: Record<string, string>;
        };
        isCommonJsRepo = pkg.type !== 'module' && !targetFiles.some((f) => /\.(?:ts|tsx|mts|mjs)$/.test(f));
        pkgHasTape = Boolean(pkg.devDependencies?.tape || pkg.dependencies?.tape);
      }
    } catch {
      // ignore malformed package.json
    }
    const usesTapeRunner =
      pkgHasTape &&
      !testArgs.includes('--test') &&
      testArgs.some((a) => /(?:^|[/\\])test[/\\].+\.js$/i.test(a));
    const testRunnerKind: DetectedTestRunnerKind = isPyProject
      ? 'pytest'
      : isGoProject
        ? 'go-test'
        : isRustProject
          ? 'cargo-test'
          : vitestCliPath
            ? 'vitest'
            : jestCliPath
              ? 'jest'
              : usesTapeRunner
                ? 'tape'
                : mochaCliPath && testRunnerLabel.toLowerCase().includes('mocha')
                  ? 'mocha'
                  : 'node-test';
    let pytestNoConftest = testArgs.includes('--noconftest');
    const firstMatchedTest = detectedTargetedTests[0] ? normalizePath(detectedTargetedTests[0]) : undefined;
    const suggestedTestDir = firstMatchedTest
      ? path.posix.dirname(firstMatchedTest)
      : isPyProject
        ? 'tests'
        : isGoProject && targetFiles[0]
          ? path.posix.dirname(targetFiles[0])
          : (vitestCliPath || jestCliPath) && targetFiles[0] && targetFiles[0].includes('/')
            ? path.posix.dirname(targetFiles[0])
            : 'test';
    const testStyleExcerpt = await extractMatchingTestStyleExcerpt(root, detectedTargetedTests);

    // Build compact cross-file call-graph & imported contract context (<100ms, zero deps)
    const crossFilePack =
      Object.keys(changedFilesContent).length > 0
        ? await buildCrossFileContextPack({
            projectRoot: root,
            changedFilesContent,
            changedLinesByFile
          })
        : {
            exportedOrChangedSymbols: [],
            importedDefinitionsExcerpt: '',
            crossFileCallersExcerpt: '',
            formattedContext: ''
          };
    const crossFileContext = crossFilePack.formattedContext || undefined;

    // Gather fast offline candidates first (<20ms): AMHR + 10 Built-In Behavioral + TS/Py Diff AST
    const allCandidates: ProposedSemanticFault[] = [];
    const amhrRefactorSpans: Array<{ filePath: string; startLine: number; endLine: number }> = [];
    const amhrSpanByFaultId: Record<string, { filePath: string; startLine: number; endLine: number }> = {};

    const isInsideAmhrRefactorSpan = (filePath: string, line: number): boolean =>
      amhrRefactorSpans.some((s) => s.filePath === filePath && line >= s.startLine && line <= s.endLine);

    if (Object.keys(changedLinesByFile).length > 0 && (options.includeBuiltinSemantic !== false || options.includeSyntacticAst !== false)) {
      const pyCandidateBin =
        testBinary && /python(?:\d+(?:\.\d+)?)?(?:\.exe)?$/i.test(path.basename(testBinary))
          ? testBinary
          : discoverPythonToolchain().pythonBin;
      const amhrAnalysis = analyzeAstModuloRefactor({
        projectRoot: root,
        diffBaseRef,
        changedFilesContent,
        changedLinesByFile,
        pyBin: pyCandidateBin,
        maxFaults: options.includeBuiltinSemantic !== false && maxSemantic > 0 ? Math.min(6, maxSemantic) : 0
      });
      amhrRefactorSpans.push(...amhrAnalysis.refactorSpans);
      Object.assign(amhrSpanByFaultId, amhrAnalysis.amhrSpanByFaultId);
      if (options.includeBuiltinSemantic !== false && maxSemantic > 0) {
        for (const af of amhrAnalysis.faults) {
          allCandidates.push(af);
        }
      }
    }

    if (options.includeBuiltinSemantic !== false) {
      let builtinAdded = allCandidates.length;
      for (const [rel, content] of Object.entries(changedFilesContent)) {
        const remaining = Math.max(0, maxSemantic - builtinAdded);
        if (remaining === 0) break;
        const builtin = extractBuiltinSemanticFaults(rel, content, changedLinesByFile[rel], remaining);
        for (const b of builtin) {
          if (isInsideAmhrRefactorSpan(b.filePath, b.line)) continue;
          if (
            !allCandidates.some(
              (c) =>
                c.filePath === b.filePath &&
                c.originalSnippet === b.originalSnippet &&
                c.mutatedSnippet === b.mutatedSnippet
            )
          ) {
            allCandidates.push(b);
            builtinAdded++;
          }
        }
      }
    }

    if (options.includeSyntacticAst !== false && maxAst > 0) {
      const astFilesContent: Record<string, string> = {};
      for (const [rel, content] of Object.entries(changedFilesContent)) {
        if (/\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs)$/.test(rel)) {
          astFilesContent[rel] = content;
        }
      }
      if (Object.keys(astFilesContent).length > 0) {
        const { mutants } = extractDiffScopedMutantsWithFilter(
          astFilesContent,
          Object.keys(changedLinesByFile).length > 0 ? changedLinesByFile : undefined,
          maxAst
        );
        for (const site of mutants) {
          if (isInsideAmhrRefactorSpan(site.filePath, site.line)) continue;
          const origContent = astFilesContent[site.filePath] ?? '';
          allCandidates.push(buildAstCandidate(site, origContent));
        }
      }
    }

    // Run upfront `llmProposer` in PARALLEL with mirror pool creation when needed
    // (skipped in fast batched mode when `survivorTriageProposer` is set & offline candidates already exist,
    // unless `deepLlmProposer: true` is explicitly requested!).
    const shouldRunUpfrontLlmProposer =
      Boolean(options.llmProposer) &&
      Object.keys(changedFilesContent).length > 0 &&
      (!options.survivorTriageProposer || Boolean(options.deepLlmProposer) || allCandidates.length < 2);

    const llmProposerPromise: Promise<ProposedSemanticFault[]> = shouldRunUpfrontLlmProposer
      ? options
          .llmProposer!({
            projectRoot: root,
            unifiedDiff,
            changedFilesContent,
            prIntent: options.prIntent,
            crossFileContext,
            maxFaults: maxSemantic
          })
          .catch(() => [])
      : Promise.resolve([]);

    // Multi-depth sparse mirror scope: untouched packages/apps/libs at ANY depth are zero-copy junctioned!
    const mirrorScope = buildSparseMirrorScope(targetFiles, detectedTargetedTests, suggestedTestDir, isPyProject);

    const poolSize = Math.max(1, Math.min(concurrency, Math.max(1, allCandidates.length + (shouldRunUpfrontLlmProposer ? 2 : 0))));
    const [pool, upfrontLlmFaults] = await Promise.all([
      createReusableMirrorPool(root, poolSize, mirrorScope),
      llmProposerPromise
    ]);
    if (upfrontLlmFaults.length > 0) {
      // Prepend LLM semantic faults so they execute first
      const dedupedLlm = upfrontLlmFaults.filter(
        (lf) =>
          !allCandidates.some(
            (c) =>
              c.filePath === lf.filePath &&
              c.originalSnippet === lf.originalSnippet &&
              c.mutatedSnippet === lf.mutatedSnippet
          )
      );
      allCandidates.unshift(...dedupedLlm);
    }

    const pyBin =
      isPyProject && testBinary && /python(?:\d+(?:\.\d+)?)?(?:\.exe)?$/i.test(path.basename(testBinary))
        ? testBinary
        : discoverPythonToolchain().pythonBin;
    // Ensure BOTH `src/`-layout AND flat-layout Python repos (`django`, `sympy`, `requests`, `click`)
    // ALWAYS import the isolated mirror's mutated source rather than stale `site-packages`!
    const hasPySrcLayout = isPyProject && fsSync.existsSync(path.join(root, 'src'));
    const buildWorkerEnv = (workerDir: string): Record<string, string> | undefined => {
      if (!isPyProject) return extraEnv;
      const prefix = hasPySrcLayout
        ? `${path.resolve(workerDir, 'src')}${path.delimiter}${path.resolve(workerDir)}`
        : path.resolve(workerDir);
      const existingPyPath = extraEnv?.PYTHONPATH ?? process.env.PYTHONPATH;
      return {
        ...(extraEnv ?? {}),
        PYTHONPATH: existingPyPath ? `${prefix}${path.delimiter}${existingPyPath}` : prefix
      };
    };
    const evaluated: EvaluatedAchFault[] = [];
    const provenProductionBugs: ProvenProductionBug[] = [];
    let baselinePassed = false;
    let baselineDurationMs = 0;
    let baselineRecoveredWithNoConftest = false;
    let baselineFailureReason: string | undefined;
    let usedWarmPythonRunner = false;
    let usedWarmVitestRunner = false;
    let usedWarmJestRunner = false;
    const timeBudgetMs =
      options.timeBudgetMs ?? (options.survivorTriageProposer || options.llmProposer ? 150_000 : 60_000);

    const prepareCandidate = (
      cand: ProposedSemanticFault
    ): { ok: true; origContent: string; mutatedContent: string } | { ok: false; failedEval: EvaluatedAchFault } => {
      const origContent = changedFilesContent[cand.filePath];
      if (!origContent) {
        return {
          ok: false,
          failedEval: {
            ...cand,
            status: 'APPLY_FAILED',
            durationMs: 0,
            equivalenceVerdict: 'NOT_APPLICABLE',
            equivalenceReason: 'Target file missing'
          }
        };
      }

      let mutatedContent: string | undefined;
      if (
        typeof cand.startOffset === 'number' &&
        typeof cand.endOffset === 'number' &&
        typeof cand.rawMutatedToken === 'string'
      ) {
        mutatedContent =
          origContent.slice(0, cand.startOffset) + cand.rawMutatedToken + origContent.slice(cand.endOffset);
      } else {
        let effectiveOrig = cand.originalSnippet;
        let effectiveMut = cand.mutatedSnippet;
        if (!origContent.includes(effectiveOrig) && origContent.includes('\r\n')) {
          const crlfOrig = effectiveOrig.replace(/\r?\n/g, '\r\n');
          if (origContent.includes(crlfOrig)) {
            effectiveOrig = crlfOrig;
            effectiveMut = effectiveMut.replace(/\r?\n/g, '\r\n');
          }
        }
        if (origContent.includes(effectiveOrig)) {
          mutatedContent = origContent.replace(effectiveOrig, effectiveMut);
        }
      }

      if (!mutatedContent || mutatedContent === origContent) {
        return {
          ok: false,
          failedEval: {
            ...cand,
            status: 'APPLY_FAILED',
            durationMs: 0,
            equivalenceVerdict: 'NOT_APPLICABLE',
            equivalenceReason: 'Original snippet not found verbatim in file'
          }
        };
      }

      if (cand.source !== 'syntactic_ast' && !checkSyntaxPreflight(cand.filePath, mutatedContent, pyBin)) {
        return {
          ok: false,
          failedEval: {
            ...cand,
            status: 'INVALID_SYNTAX',
            durationMs: 0,
            equivalenceVerdict: 'NOT_APPLICABLE',
            equivalenceReason: 'Discarded by syntax pre-flight guard'
          }
        };
      }

      return { ok: true, origContent, mutatedContent };
    };

    const finalizeEvaluatedFault = async (
      worker: MirrorWorker,
      cand: ProposedSemanticFault,
      origContent: string,
      mutatedContent: string,
      status: EvaluatedAchFault['status'],
      durationMs: number
    ): Promise<EvaluatedAchFault> => {
      let equivalenceVerdict: EvaluatedAchFault['equivalenceVerdict'] = 'NOT_APPLICABLE';
      let equivalenceReason: string | undefined;

      if (status === 'SURVIVED') {
        const detEq = classifyDeterministicEquivalence(cand, origContent);
        if (detEq.isEquivalentOrCosmetic) {
          equivalenceVerdict = 'EQUIVALENT_OR_COSMETIC';
          equivalenceReason = detEq.reason;
        } else if (options.survivorTriageProposer) {
          // Deferred to single-shot batched survivor triage + zero-homework test synthesizer after mutant batch
          equivalenceVerdict = 'REAL_GAP';
        } else if (options.equivalenceJudge) {
          try {
            const ctxLines = origContent
              .split(/\r?\n/)
              .slice(Math.max(0, cand.line - 6), cand.line + 6)
              .join('\n');
            const judgeRes = await options.equivalenceJudge({
              fault: cand,
              surroundingContext: ctxLines,
              prIntent: options.prIntent
            });
            const isStructuralNonEquiv =
              cand.category === 'differential_behavior_drift' ||
              cand.category === 'missing_guard' ||
              cand.category === 'auth_or_crypto_bypass' ||
              cand.category === 'regex_anchor_bypass';
            equivalenceVerdict =
              judgeRes.isEquivalentOrCosmetic && !isStructuralNonEquiv ? 'EQUIVALENT_OR_COSMETIC' : 'REAL_GAP';
            equivalenceReason = judgeRes.reason;
          } catch {
            equivalenceVerdict = 'REAL_GAP';
          }
        } else {
          equivalenceVerdict = 'REAL_GAP';
        }
      }

      let suggestedTestVerified = false;
      let suggestedTestVerificationStatus: EvaluatedAchFault['suggestedTestVerificationStatus'] = 'NOT_ATTEMPTED';
      if (
        !options.survivorTriageProposer &&
        status === 'SURVIVED' &&
        equivalenceVerdict === 'REAL_GAP' &&
        options.verifySuggestedTests !== false &&
        cand.suggestedTestCode
      ) {
        suggestedTestVerificationStatus = await verifySuggestedTestAgainstWorker({
          workerDir: worker.dir,
          targetFilePath: cand.filePath,
          origContent,
          mutatedContent,
          suggestedTestCode: cand.suggestedTestCode,
          pyBin,
          testRunnerKind,
          isCommonJsRepo,
          suggestedTestDir,
          vitestCliPath,
          jestCliPath,
          mochaCliPath,
          pytestNoConftest,
          timeoutMs: perMutantTimeoutMs,
          extraEnv: buildWorkerEnv(worker.dir)
        });
        suggestedTestVerified = suggestedTestVerificationStatus === 'VERIFIED_KILLS_MUTANT';
      }

      return {
        ...cand,
        status,
        durationMs,
        equivalenceVerdict,
        equivalenceReason,
        suggestedTestVerified,
        suggestedTestVerificationStatus
      };
    };

    const resolveToolPathIfAncestorOnly = (tok: string): string => {
      if (!tok || path.isAbsolute(tok)) return tok;
      if (/^(?:\.\/|\.\\)?(?:node_modules|\.venv|venv)[/\\]/.test(tok)) {
        const inMirror = path.resolve(pool[0]!.dir, tok);
        const inRoot = path.resolve(root, tok);
        if (!fsSync.existsSync(inMirror) && fsSync.existsSync(inRoot)) {
          return inRoot;
        }
      }
      return tok;
    };
    testBinary = resolveToolPathIfAncestorOnly(testBinary);
    testArgs = testArgs.map(resolveToolPathIfAncestorOnly);
    mutantTestArgs = failFast ? injectFailFastTestArgs(testBinary, testArgs) : testArgs;

    const useCoverageGuidance = options.coverageMode !== 'strict';
    let baselineCoverage: DiffCoverageMap = { byFile: {} };
    try {
      const worker0Env = buildWorkerEnv(pool[0]!.dir);
      const covSession = useCoverageGuidance
        ? await prepareBaselineCoverageSession({
            workerDir: pool[0]!.dir,
            isPyProject,
            changedFilesContent,
            baseEnv: worker0Env,
            testRunnerKind,
            testArgs
          }).catch(() => null)
        : null;
      const worker0BaseEnv = covSession ? { ...worker0Env, ...covSession.extraEnv } : worker0Env;
      const baselineTestArgs =
        covSession?.extraTestArgs && covSession.extraTestArgs.length > 0
          ? [...testArgs, ...covSession.extraTestArgs]
          : testArgs;
      let baseRes = await runTestInDir(pool[0]!.dir, testBinary, baselineTestArgs, perMutantTimeoutMs * 2, worker0BaseEnv);

      // Graceful Baseline Auto-Recovery for Python repos whose tests/conftest.py imports optional plugins:
      if (
        !baseRes.passed &&
        isPyProject &&
        !pytestNoConftest &&
        /conftest\.py/i.test(baseRes.output) &&
        /(?:ModuleNotFoundError|ImportError)/i.test(baseRes.output)
      ) {
        const retryArgs =
          testArgs[0] === '-c' && typeof testArgs[1] === 'string' && testArgs[1].includes('pytest.main(')
            ? ['-c', testArgs[1].replace(/pytest\.main\(\[/, 'pytest.main(["--noconftest", '), ...testArgs.slice(2)]
            : [...testArgs, '--noconftest'];
        const retryRes = await runTestInDir(pool[0]!.dir, testBinary, retryArgs, perMutantTimeoutMs * 2, worker0BaseEnv);
        if (retryRes.passed) {
          baseRes = retryRes;
          testArgs = retryArgs;
          mutantTestArgs = failFast ? injectFailFastTestArgs(testBinary, testArgs) : testArgs;
          pytestNoConftest = true;
          baselineRecoveredWithNoConftest = true;
        }
      }

      // Graceful Baseline Auto-Recovery for Jest repos whose jest.config enforces a global coverageThreshold
      // or whose older Jest CLI rejects `--coverageProvider=v8`: fall back cleanly to plain `testArgs` / `--coverage=false`.
      if (
        !baseRes.passed &&
        testRunnerKind === 'jest' &&
        covSession?.kind === 'jest_istanbul' &&
        (/coverage threshold|Unknown option|Invalid option/i.test(baseRes.output) ||
          (!/\bFAIL\s+\S/.test(baseRes.output) && !/\b[1-9]\d*\s+failed\b/i.test(baseRes.output)))
      ) {
        const retryArgs = testArgs.some((a) => a.startsWith('--coverage'))
          ? testArgs
          : [...testArgs, '--coverage=false'];
        const retryRes = await runTestInDir(pool[0]!.dir, testBinary, retryArgs, perMutantTimeoutMs * 2, worker0Env);
        if (retryRes.passed) {
          baseRes = retryRes;
          testArgs = retryArgs;
          mutantTestArgs = failFast ? injectFailFastTestArgs(testBinary, testArgs) : testArgs;
        }
      } else if (
        !baseRes.passed &&
        testRunnerKind === 'jest' &&
        /coverage threshold/i.test(baseRes.output) &&
        !/\bFAIL\s+\S/.test(baseRes.output) &&
        !/\b[1-9]\d*\s+failed\b/i.test(baseRes.output) &&
        !testArgs.some((a) => a.startsWith('--coverage'))
      ) {
        const retryArgs = [...testArgs, '--coverage=false'];
        const retryRes = await runTestInDir(pool[0]!.dir, testBinary, retryArgs, perMutantTimeoutMs * 2, worker0BaseEnv);
        if (retryRes.passed) {
          baseRes = retryRes;
          testArgs = retryArgs;
          mutantTestArgs = failFast ? injectFailFastTestArgs(testBinary, testArgs) : testArgs;
        }
      }

      baselineCoverage = await finalizeBaselineCoverageSession(covSession, changedFilesContent).catch(() => ({ byFile: {} }));

      baselinePassed = baseRes.passed;
      baselineDurationMs = baseRes.durationMs;
      if (baselinePassed && options.e2eCmd && options.e2eCmd.trim().length > 0) {
        const e2eParts = options.e2eCmd.trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((s) => s.replace(/^["']|["']$/g, '')) ?? [];
        if (e2eParts.length > 0) {
          const e2eRes = await runTestInDir(
            pool[0]!.dir,
            e2eParts[0]!,
            e2eParts.slice(1),
            perMutantTimeoutMs * 3,
            worker0Env
          );
          baselineDurationMs += e2eRes.durationMs;
          if (!e2eRes.passed) {
            baselinePassed = false;
            baselineFailureReason = `E2E smoke command failed: ${e2eRes.output.split(/\r?\n/).find((l) => l.trim().length > 0)?.slice(0, 120) ?? 'non-zero exit'}`;
          }
        }
      }
      usageMetrics.baselineMs = Number(baselineDurationMs.toFixed(1));
      if (!baselinePassed) {
        const pyMod = /No module named ['"]([^'"]+)['"]/.exec(baseRes.output);
        const jsMod = /Cannot find (?:module|package) ['"]([^'"]+)['"]/.exec(baseRes.output);
        baselineFailureReason = pyMod
          ? `Missing Python dependency '${pyMod[1]}'`
          : jsMod
            ? `Missing Node dependency '${jsMod[1]}'`
            : baseRes.timedOut
              ? `Baseline test suite timed out after ${Math.round((perMutantTimeoutMs * 2) / 1000)}s`
              : baseRes.output.split(/\r?\n/).find((l) => /(?:Error|FAILED|AssertionError)/i.test(l))?.trim().slice(0, 140) ??
                'Baseline tests exited non-zero';
      }

      if (baselinePassed && allCandidates.length > 0) {
        const tMutStart = performance.now();
        const runnable: Array<{ cand: ProposedSemanticFault; origContent: string; mutatedContent: string }> = [];
        for (const cand of allCandidates) {
          const prep = prepareCandidate(cand);
          if (!prep.ok) {
            evaluated.push(prep.failedEval);
          } else {
            runnable.push({ cand, origContent: prep.origContent, mutatedContent: prep.mutatedContent });
          }
        }

        const allPyTargets = runnable.length > 0 && runnable.every((r) => r.cand.filePath.endsWith('.py'));
        const allTsJsTargets =
          runnable.length > 0 && runnable.every((r) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(r.cand.filePath));
        const pyCfg =
          options.warmPythonRunner !== false && allPyTargets
            ? parsePytestRunnerConfig(testBinary, testArgs, root)
            : null;
        const vitestCfg =
          options.warmVitestRunner !== false && allTsJsTargets
            ? parseVitestRunnerConfig(testBinary, testArgs, root)
            : null;
        const jestCfg =
          options.warmJestRunner !== false && allTsJsTargets && !vitestCfg
            ? parseJestRunnerConfig(testBinary, testArgs, root)
            : null;

        let warmHandled = false;

        // Fast Path A: Warm Single-Process Python `pytest` Batch Runner
        if (pyCfg && runnable.length >= 2) {
          const shards: Array<typeof runnable> = Array.from({ length: pool.length }, () => []);
          runnable.forEach((item, idx) => shards[idx % pool.length]!.push(item));

          const remainingWarmBudgetMs = Math.max(8_000, Math.round(timeBudgetMs - (performance.now() - tStart)));
          const batchResults = await Promise.all(
            pool.map((w, wIdx) =>
              runWarmPythonPytestBatch({
                workerDir: w.dir,
                pyBin: testBinary!,
                pyRoot: pyCfg.pyRoot,
                pytestTargets: pyCfg.pytestTargets,
                batch: shards[wIdx]!.map((s) => ({
                  id: s.cand.id,
                  filePath: s.cand.filePath,
                  origContent: s.origContent,
                  mutatedContent: s.mutatedContent
                })),
                timeoutMs: perMutantTimeoutMs,
                budgetMs: remainingWarmBudgetMs,
                extraEnv: buildWorkerEnv(w.dir)
              })
            )
          );

          if (batchResults.every((m) => m !== null)) {
            usedWarmPythonRunner = true;
            warmHandled = true;
            const merged = new Map<string, { passed: boolean; durationMs: number }>();
            for (const m of batchResults) {
              if (m) for (const [k, v] of m.entries()) merged.set(k, v);
            }
            let warmBudgetCapped = 0;
            for (let i = 0; i < runnable.length; i++) {
              const item = runnable[i]!;
              const outcome = merged.get(item.cand.id);
              if (!outcome) {
                warmBudgetCapped++;
                continue;
              }
              const status: EvaluatedAchFault['status'] = outcome.passed ? 'SURVIVED' : 'KILLED';
              evaluated.push(
                await finalizeEvaluatedFault(
                  pool[i % pool.length]!,
                  item.cand,
                  item.origContent,
                  item.mutatedContent,
                  status,
                  outcome?.durationMs ?? 0
                )
              );
            }
            if (warmBudgetCapped > 0) {
              usageMetrics.budgetCappedMutantsCount = (usageMetrics.budgetCappedMutantsCount ?? 0) + warmBudgetCapped;
            }
          }
        }

        // Fast Path B: Warm Single-Process TypeScript/Vitest (`vmThreads`) Batch Runner
        if (!warmHandled && vitestCfg && runnable.length >= 2) {
          const shards: Array<typeof runnable> = Array.from({ length: pool.length }, () => []);
          runnable.forEach((item, idx) => shards[idx % pool.length]!.push(item));

          const batchResults = await Promise.all(
            pool.map((w, wIdx) =>
              runWarmVitestBatch({
                workerDir: w.dir,
                vitestNodePath: vitestCfg.vitestNodePath,
                vitestTargets: vitestCfg.vitestTargets,
                batch: shards[wIdx]!.map((s) => ({
                  id: s.cand.id,
                  filePath: s.cand.filePath,
                  origContent: s.origContent,
                  mutatedContent: s.mutatedContent
                })),
                timeoutMs: perMutantTimeoutMs,
                extraEnv: buildWorkerEnv(w.dir)
              })
            )
          );

          if (batchResults.every((m) => m !== null)) {
            usedWarmVitestRunner = true;
            warmHandled = true;
            const merged = new Map<string, { passed: boolean; durationMs: number }>();
            for (const m of batchResults) {
              if (m) for (const [k, v] of m.entries()) merged.set(k, v);
            }
            for (let i = 0; i < runnable.length; i++) {
              const item = runnable[i]!;
              const outcome = merged.get(item.cand.id);
              const status: EvaluatedAchFault['status'] = outcome ? (outcome.passed ? 'SURVIVED' : 'KILLED') : 'TIMEOUT';
              evaluated.push(
                await finalizeEvaluatedFault(
                  pool[i % pool.length]!,
                  item.cand,
                  item.origContent,
                  item.mutatedContent,
                  status,
                  outcome?.durationMs ?? 0
                )
              );
            }
          }
        }

        // Fast Path C: Warm Single-Process Jest Batch Runner
        if (!warmHandled && jestCfg && runnable.length >= 2) {
          const shards: Array<typeof runnable> = Array.from({ length: pool.length }, () => []);
          runnable.forEach((item, idx) => shards[idx % pool.length]!.push(item));

          const batchResults = await Promise.all(
            pool.map((w, wIdx) =>
              runWarmJestBatch({
                workerDir: w.dir,
                jestPkgPath: jestCfg.jestPkgPath,
                jestTargets: jestCfg.jestTargets,
                batch: shards[wIdx]!.map((s) => ({
                  id: s.cand.id,
                  filePath: s.cand.filePath,
                  origContent: s.origContent,
                  mutatedContent: s.mutatedContent
                })),
                timeoutMs: perMutantTimeoutMs,
                extraEnv: buildWorkerEnv(w.dir)
              })
            )
          );

          if (batchResults.every((m) => m !== null)) {
            usedWarmJestRunner = true;
            warmHandled = true;
            const merged = new Map<string, { passed: boolean; durationMs: number }>();
            for (const m of batchResults) {
              if (m) for (const [k, v] of m.entries()) merged.set(k, v);
            }
            for (let i = 0; i < runnable.length; i++) {
              const item = runnable[i]!;
              const outcome = merged.get(item.cand.id);
              const status: EvaluatedAchFault['status'] = outcome ? (outcome.passed ? 'SURVIVED' : 'KILLED') : 'TIMEOUT';
              evaluated.push(
                await finalizeEvaluatedFault(
                  pool[i % pool.length]!,
                  item.cand,
                  item.origContent,
                  item.mutatedContent,
                  status,
                  outcome?.durationMs ?? 0
                )
              );
            }
          }
        }

        // Fallback: Standard Reusable-Worker Subprocess Path (node --test, Go, Rust, or warm-runner fallback)
        // Adaptive Time Budget Guard: stops cleanly before exceeding `timeBudgetMs` on slow test suites!
        if (!warmHandled && runnable.length > 0) {
          let nextIdx = 0;
          let budgetCapped = 0;
          const runWorkerLoop = async (worker: MirrorWorker): Promise<void> => {
            while (true) {
              const idx = nextIdx++;
              if (idx >= runnable.length) return;
              const elapsedSoFar = performance.now() - tStart;
              if (idx > 0 && elapsedSoFar + Math.min(baselineDurationMs, perMutantTimeoutMs) * 0.6 > timeBudgetMs) {
                budgetCapped++;
                continue;
              }
              const { cand, origContent, mutatedContent } = runnable[idx]!;
              const targetAbs = path.resolve(worker.dir, cand.filePath);
              await fs.writeFile(targetAbs, mutatedContent, 'utf8');
              try {
                const res = await runTestInDir(worker.dir, testBinary!, mutantTestArgs, perMutantTimeoutMs, buildWorkerEnv(worker.dir));
                const status: EvaluatedAchFault['status'] = res.timedOut ? 'TIMEOUT' : res.passed ? 'SURVIVED' : 'KILLED';
                evaluated.push(
                  await finalizeEvaluatedFault(worker, cand, origContent, mutatedContent, status, res.durationMs)
                );
              } finally {
                await fs.writeFile(targetAbs, origContent, 'utf8');
              }
            }
          };
          await Promise.all(pool.map((w) => runWorkerLoop(w)));
          if (budgetCapped > 0) {
            usageMetrics.budgetCappedMutantsCount = budgetCapped;
          }
        }
        usageMetrics.mutantExecMs = Number((performance.now() - tMutStart).toFixed(1));
      }

      // Coverage-Guided Precision-First AMHR Dominance (v12.0):
      //   1. If a surviving secondary mutant sits on a mechanically proven 0%-covered PR branch/line
      //      (excluding trivial defensive null/type guards) OR is a direct `return`-line relational boundary
      //      (`<=` <-> `<`), PROTECT it from Rule B downgrade and PROMOTE to `high` severity (catching
      //      real "Weak-Test Agent PR" bugs where a happy-path test killed whole-function AMHR!).
      //   2. Otherwise, if reverting the enclosing symbol (`amhr_*`) was KILLED by tests, downgrade
      //      unverified secondary survivors inside that `killedAmhrSpan` to `low` severity (0% FP noise).
      const applyAmhrKilledDominance = (items: EvaluatedAchFault[]): void => {
        const killedSpans: Array<{ filePath: string; startLine: number; endLine: number }> = [];
        for (const e of items) {
          if (e.id.startsWith('amhr_') && (e.status === 'KILLED' || e.status === 'TIMEOUT')) {
            const span = amhrSpanByFaultId[e.id];
            if (span) killedSpans.push(span);
          }
        }
        for (const e of items) {
          if (e.status !== 'SURVIVED' || e.id.startsWith('amhr_')) continue;
          const origContent = changedFilesContent[e.filePath] ?? '';
          const covCheck = isMutantOnUncoveredDiffBranch({
            filePath: e.filePath,
            line: e.line,
            category: e.category,
            startOffset: e.startOffset,
            origContent,
            coverage: baselineCoverage
          });
          const lineText = origContent.split(/\r?\n/)[Math.max(0, e.line - 1)] ?? '';
          const isDirectReturnBoundary =
            e.description.includes('(relational_boundary)') && /^\s*return\b/.test(lineText);
          const isDirectReturnDegenerateArith =
            e.description.includes('(degenerate_arithmetic_probe)') && /^\s*return\b/.test(lineText);

          if (useCoverageGuidance && (covCheck.uncovered || isDirectReturnBoundary || isDirectReturnDegenerateArith)) {
            e.severity = 'high';
            if (covCheck.uncovered && !e.description.startsWith('[0% Branch Coverage]')) {
              e.description = `[0% Branch Coverage] ${e.description} (${covCheck.reason ?? '0 hits'})`;
            } else if (isDirectReturnDegenerateArith && !e.description.startsWith('[Tautological Fixed-Point Test]')) {
              e.description = `[Tautological Fixed-Point Test] ${e.description} (test suite only checks algebraic fixed points where \`*\` == \`**\`)`;
            }
            continue;
          }

          if (
            killedSpans.length > 0 &&
            !e.suggestedTestVerified &&
            e.severity === 'high' &&
            killedSpans.some((s) => s.filePath === e.filePath && e.line >= s.startLine && e.line <= s.endLine)
          ) {
            e.severity = 'low';
          }
        }
      };
      applyAmhrKilledDominance(evaluated);

      // Phase 1.5 (Zero-Homework Single-Shot Batched Survivor Triage + Direct PR-Diff Bug Hunting):
      // Replaces N serial equivalence + bug-hunter LLM calls with ONE fast batched call that:
      //   1. Triages equivalence across up to 4 surviving faults
      //   2. Synthesizes idiomatic runnable tests (Vitest / Jest / node:test / pytest) for builtin + AST + LLM survivors
      //   3. Hunts concrete crashes/regressions directly on PR diff hunks even when 0 AST mutants survived!
      let batchedTriageRan = false;
      const batchedTriageLatentBugs: BugCandidateRepro[] = [];
      if (baselinePassed && options.survivorTriageProposer) {
        const runnableById = new Map<string, { origContent: string; mutatedContent: string }>();
        for (const cand of allCandidates) {
          const prep = prepareCandidate(cand);
          if (prep.ok) runnableById.set(cand.id, { origContent: prep.origContent, mutatedContent: prep.mutatedContent });
        }

        const candidateSurvivors = evaluated
          .filter((e) => e.status === 'SURVIVED' && e.equivalenceVerdict === 'REAL_GAP')
          .sort((a, b) => {
            const sevScore = (s: AchFaultSeverity) => (s === 'high' ? 2 : s === 'medium' ? 1 : 0);
            const srcScore = (src: ProposedSemanticFault['source']) =>
              src === 'builtin_semantic' ? 2 : src === 'llm_ach' ? 2 : 1;
            return sevScore(b.severity) + srcScore(b.source) - (sevScore(a.severity) + srcScore(a.source));
          })
          .slice(0, 4);

        const prDiffHunks: Array<{ filePath: string; line: number; functionSnippet: string }> = [];
        const seenHunkScope = new Set<string>();
        for (const [rel, origContent] of Object.entries(changedFilesContent)) {
          const changed = changedLinesByFile[rel];
          if (!changed || changed.size === 0) continue;
          for (const ln of changed) {
            if (prDiffHunks.length >= 3) break;
            const fnCtx = extractEnclosingFunctionContext(origContent, ln);
            const key = `${rel}:${fnCtx.startLine}`;
            if (seenHunkScope.has(key)) continue;
            seenHunkScope.add(key);
            prDiffHunks.push({ filePath: rel, line: ln, functionSnippet: fnCtx.snippet });
          }
        }

        if (candidateSurvivors.length > 0 || prDiffHunks.length > 0) {
          batchedTriageRan = true;
          try {
            const triageRes = await options.survivorTriageProposer({
              projectRoot: root,
              testRunnerKind,
              isCommonJsRepo,
              suggestedTestDir,
              testStyleExcerpt,
              unifiedDiff,
              prIntent: options.prIntent,
              crossFileContext,
              survivors: candidateSurvivors.map((s) => ({
                faultId: s.id,
                filePath: s.filePath,
                line: s.line,
                category: s.category,
                description: s.description,
                originalSnippet: s.originalSnippet,
                mutatedSnippet: s.mutatedSnippet,
                functionSnippet: extractEnclosingFunctionContext(changedFilesContent[s.filePath] ?? '', s.line).snippet
              })),
              prDiffHunks
            });

            batchedTriageLatentBugs.push(...triageRes.latentBugs);

            const verifyCandidates = async (targets: EvaluatedAchFault[]): Promise<void> => {
              for (const s of targets) {
                if (
                  s.equivalenceVerdict === 'REAL_GAP' &&
                  options.verifySuggestedTests !== false &&
                  s.suggestedTestCode
                ) {
                  const pair = runnableById.get(s.id);
                  if (pair) {
                    const tVer0 = performance.now();
                    s.suggestedTestVerificationStatus = await verifySuggestedTestAgainstWorker({
                      workerDir: pool[0]!.dir,
                      targetFilePath: s.filePath,
                      origContent: pair.origContent,
                      mutatedContent: pair.mutatedContent,
                      suggestedTestCode: s.suggestedTestCode,
                      pyBin,
                      testRunnerKind,
                      isCommonJsRepo,
                      suggestedTestDir,
                      vitestCliPath,
                      jestCliPath,
                      mochaCliPath,
                      pytestNoConftest,
                      timeoutMs: perMutantTimeoutMs,
                      extraEnv: worker0Env
                    });
                    usageMetrics.verificationMs = Number((usageMetrics.verificationMs + (performance.now() - tVer0)).toFixed(1));
                    s.suggestedTestVerified = s.suggestedTestVerificationStatus === 'VERIFIED_KILLS_MUTANT';
                  }
                }
              }
            };

            const isLockedStructural = (f: EvaluatedAchFault): boolean =>
              f.category === 'differential_behavior_drift' ||
              f.category === 'missing_guard' ||
              f.category === 'auth_or_crypto_bypass' ||
              f.category === 'regex_anchor_bypass';

            for (const s of candidateSurvivors) {
              const entry = triageRes.byFaultId[s.id];
              if (entry) {
                s.equivalenceVerdict =
                  entry.isEquivalentOrCosmetic && !isLockedStructural(s) ? 'EQUIVALENT_OR_COSMETIC' : 'REAL_GAP';
                s.equivalenceReason = entry.reason;
                if (s.equivalenceVerdict === 'REAL_GAP' && entry.suggestedTestCode && !s.suggestedTestCode) {
                  s.suggestedTestCode = entry.suggestedTestCode;
                }
              }
            }
            await verifyCandidates(candidateSurvivors);

            // Bounded 1-turn self-repair retry for any generated test that failed on original or did not kill the mutant
            const needsRepair = candidateSurvivors
              .filter(
                (s) =>
                  s.equivalenceVerdict === 'REAL_GAP' &&
                  (s.suggestedTestVerificationStatus === 'FAILED_ON_ORIGINAL' ||
                    s.suggestedTestVerificationStatus === 'DID_NOT_KILL_MUTANT')
              )
              .slice(0, 3);
            if (needsRepair.length > 0 && options.verifySuggestedTests !== false) {
              const feedback: Record<string, string> = {};
              for (const s of needsRepair) {
                feedback[s.id] =
                  s.suggestedTestVerificationStatus === 'FAILED_ON_ORIGINAL'
                    ? `Previous test FAILED_ON_ORIGINAL unmodified code. Fix imports, fixtures, or assertions so it PASSES on unmodified code and FAILS when mutated.\nPrevious test:\n${(s.suggestedTestCode ?? '').slice(0, 1200)}`
                    : `Previous test PASSED on original code AND STILL PASSED on mutated code (DID_NOT_KILL_MUTANT). Directly invoke the exact mutated branch/expression and assert the changed observable return value or side effect.\nPrevious test:\n${(s.suggestedTestCode ?? '').slice(0, 1200)}`;
              }
              try {
                const repairRes = await options.survivorTriageProposer({
                  projectRoot: root,
                  testRunnerKind,
                  isCommonJsRepo,
                  suggestedTestDir,
                  testStyleExcerpt,
                  unifiedDiff,
                  prIntent: options.prIntent,
                  crossFileContext,
                  survivors: needsRepair.map((s) => ({
                    faultId: s.id,
                    filePath: s.filePath,
                    line: s.line,
                    category: s.category,
                    description: s.description,
                    originalSnippet: s.originalSnippet,
                    mutatedSnippet: s.mutatedSnippet,
                    functionSnippet: extractEnclosingFunctionContext(changedFilesContent[s.filePath] ?? '', s.line).snippet
                  })),
                  prDiffHunks: [],
                  previousTestFeedback: feedback
                });
                const repairedTargets: EvaluatedAchFault[] = [];
                for (const s of needsRepair) {
                  const rep = repairRes.byFaultId[s.id];
                  if (rep?.isEquivalentOrCosmetic && !isLockedStructural(s)) {
                    s.equivalenceVerdict = 'EQUIVALENT_OR_COSMETIC';
                    s.equivalenceReason = rep.reason;
                    s.suggestedTestVerified = false;
                  } else if (rep?.suggestedTestCode && rep.suggestedTestCode.trim() !== s.suggestedTestCode?.trim()) {
                    s.suggestedTestCode = rep.suggestedTestCode.trim();
                    repairedTargets.push(s);
                  }
                }
                if (repairedTargets.length > 0) {
                  await verifyCandidates(repairedTargets);
                }
              } catch {
                // Keep original verification status; strict zero-unverified inline policy suppresses unverified items
              }
            }

            // Monotonicity guard for AMHR diff-revert proofs (`amhr_*`):
            // If an optional LLM bonus test failed verification, strip the unverified test code
            // (preserving 0% unverified test leakage) without discarding the mechanically proven base-revert gap!
            for (const s of candidateSurvivors) {
              if (
                s.id.startsWith('amhr_') &&
                (s.suggestedTestVerificationStatus === 'FAILED_ON_ORIGINAL' ||
                  s.suggestedTestVerificationStatus === 'DID_NOT_KILL_MUTANT')
              ) {
                s.suggestedTestCode = undefined;
                s.suggestedTestVerified = false;
                s.suggestedTestVerificationStatus = 'NOT_ATTEMPTED';
              }
            }
          } catch {
            // Fall back gracefully — survivors remain REAL_GAP with zero unverified claims
          }
        }
      }

      // Phase 2 ("Catch & Prove"): Mechanically verify real production bugs on UNMODIFIED code!
      // Runs even when all AST mutants were killed OR when a diff had 0 mutable operators!
      if (baselinePassed && options.detectLatentBugs !== false) {
        const tPhase2Start = performance.now();
        const pushProvenBug = (proven: ProvenProductionBug): void => {
          const errPrefix = proven.errorSignature.slice(0, 32);
          if (
            !provenProductionBugs.some(
              (b) =>
                b.filePath === proven.filePath &&
                Math.abs(b.line - proven.line) <= 5 &&
                (b.bugClass === proven.bugClass ||
                  b.errorSignature === proven.errorSignature ||
                  b.errorSignature.slice(0, 32) === errPrefix)
            )
          ) {
            provenProductionBugs.push(proven);
          }
        };

        const survivingRealGaps = evaluated.filter(
          (e) => e.status === 'SURVIVED' && e.equivalenceVerdict === 'REAL_GAP'
        );
        const inspectedDetScopes = new Set<string>();
        const inspectedLlmScopes = new Set<string>();
        const detCandidates: BugCandidateRepro[] = [];

        // 2A. Deterministic bug probes across all diff-scoped lines (or all functions in explicit targetFiles)
        for (const [rel, origContent] of Object.entries(changedFilesContent)) {
          const scopedLines = changedLinesByFile[rel];
          let probeLines: number[];
          if (scopedLines && scopedLines.size > 0) {
            probeLines = Array.from(scopedLines);
          } else {
            const fnDefLines: number[] = [];
            const contentLines = origContent.split(/\r?\n/);
            for (let idx = 0; idx < contentLines.length; idx++) {
              if (/^\s*(?:async\s+)?(?:def\s+\w+|(?:export\s+)?function\s+\w+)\s*\(/.test(contentLines[idx]!)) {
                fnDefLines.push(idx + 1);
              }
            }
            probeLines = [
              ...fnDefLines,
              ...survivingRealGaps.filter((g) => g.filePath === rel).map((g) => g.line)
            ];
          }
          for (const ln of probeLines) {
            const fnCtx = extractEnclosingFunctionContext(origContent, ln);
            const scopeKey = `${rel}:${fnCtx.startLine}`;
            if (inspectedDetScopes.has(scopeKey)) continue;
            inspectedDetScopes.add(scopeKey);
            detCandidates.push(
              ...synthesizeDeterministicBugProbes({
                filePath: rel,
                line: ln,
                fileContent: origContent
              })
            );
          }
        }

        for (const cand of detCandidates) {
          const { proven } = await executeAndVerifyBugReproDetailed({
            workerDir: pool[0]!.dir,
            candidate: cand,
            pyBin,
            timeoutMs: perMutantTimeoutMs,
            extraEnv
          });
          if (proven) pushProvenBug(proven);
        }

        // 2A-ii. Zero-LLM Executable Spec-Contract Verification (`--intent` + docstrings/doctests/JSDoc)
        if (Object.keys(changedFilesContent).length > 0) {
          const specBugs = await runSpecContractOracle({
            workerDir: pool[0]!.dir,
            prIntent: options.prIntent,
            changedFilesContent,
            changedLinesByFile,
            pyBin,
            timeoutMs: perMutantTimeoutMs,
            extraEnv: worker0Env
          });
          for (const sb of specBugs) pushProvenBug(sb);
        }

        // 2B. Active Type-Aware Edge-Case Crash Fuzzer + Differential "Dodgy Diff" JiTTests & Base-Revert Behavioral Oracle
        if (options.enableActiveFuzzer !== false && Object.keys(changedFilesContent).length > 0) {
          const { bugs: fuzzBugs, behavioralDiffGaps } = await runActiveFuzzerAndDifferentialJiTTestsDetailed({
            projectRoot: root,
            workerDir: pool[0]!.dir,
            diffBaseRef,
            changedFilesContent,
            changedLinesByFile,
            pyBin,
            testBinary,
            testArgs: mutantTestArgs,
            timeoutMs: perMutantTimeoutMs,
            extraEnv: worker0Env
          });
          for (const b of fuzzBugs) pushProvenBug(b);
          for (const g of behavioralDiffGaps) evaluated.push(g);

          // 2B-ii. Stateful HTTP/API Differential Probe (in-process Fetch/Hono/Next.js 5xx & auth-bypass regressions)
          const httpBugs = await runStatefulHttpDifferentialProbe({
            projectRoot: root,
            workerDir: pool[0]!.dir,
            diffBaseRef,
            changedFilesContent,
            changedLinesByFile,
            timeoutMs: perMutantTimeoutMs,
            extraEnv: worker0Env
          });
          for (const hb of httpBugs) pushProvenBug(hb);
        }

        // 2B-iii. Diff-Scoped SQL / Migration / CI / IaC Contract Gate + Live Ephemeral SQLite Migration Sandbox
        if (Object.keys(changedFilesContent).length > 0) {
          const infraBugs = runInfraAndMigrationContractGate({
            changedFilesContent,
            changedLinesByFile
          });
          for (const ib of infraBugs) pushProvenBug(ib);

          const liveSqlBugs = await runLiveSqlMigrationSandbox({
            projectRoot: root,
            diffBaseRef,
            changedFilesContent,
            changedLinesByFile,
            pgUrl: options.pgUrl,
            pgContainer: options.pgContainer
          });
          for (const sb of liveSqlBugs) pushProvenBug(sb);
        }

        // 2B-iv. Live Full-Stack Multi-Service App Server + Headless Chrome/Edge CDP Differential E2E Sandbox
        if (options.appCmd && options.appCmd.trim().length > 0 && Object.keys(changedFilesContent).length > 0) {
          const browserBugs = await runFullstackBrowserDifferentialSandbox({
            projectRoot: root,
            workerDir: pool[0]!.dir,
            diffBaseRef,
            appCmd: options.appCmd,
            serviceCmds: options.serviceCmds,
            appRoutes: options.appRoutes,
            appAuthHeader: options.appAuthHeader,
            changedFilesContent,
            changedLinesByFile,
            timeoutMs: perMutantTimeoutMs,
            extraEnv: worker0Env
          });
          for (const bb of browserBugs) pushProvenBug(bb);
        }

        // 2C. Execute batched LLM Catching-JiTTest candidates (or legacy per-gap bugReproProposer with 2-turn self-repair)
        for (const cand of batchedTriageLatentBugs) {
          const detail = await executeAndVerifyBugReproDetailed({
            workerDir: pool[0]!.dir,
            candidate: cand,
            pyBin,
            timeoutMs: perMutantTimeoutMs,
            extraEnv
          });
          if (detail.proven) {
            pushProvenBug(detail.proven);
          } else if (detail.brokenReproError && options.bugReproProposer) {
            const origContent = changedFilesContent[cand.filePath];
            if (origContent) {
              try {
                const fnCtx = extractEnclosingFunctionContext(origContent, cand.line);
                const repaired = await options.bugReproProposer({
                  filePath: cand.filePath,
                  line: cand.line,
                  functionSnippet: fnCtx.snippet,
                  survivingMutantDescription: cand.title,
                  prIntent: options.prIntent,
                  crossFileContext,
                  previousAttemptError: detail.brokenReproError
                });
                for (const rc of repaired) {
                  const rDetail = await executeAndVerifyBugReproDetailed({
                    workerDir: pool[0]!.dir,
                    candidate: rc,
                    pyBin,
                    timeoutMs: perMutantTimeoutMs,
                    extraEnv
                  });
                  if (rDetail.proven) pushProvenBug(rDetail.proven);
                }
              } catch {
                // Ignore transient repair failure
              }
            }
          }
        }

        if (options.bugReproProposer && !batchedTriageRan) {
          for (const gap of survivingRealGaps.slice(0, 4)) {
            const origContent = changedFilesContent[gap.filePath];
            if (!origContent) continue;
            const fnCtx = extractEnclosingFunctionContext(origContent, gap.line);
            const scopeKey = `${gap.filePath}:${fnCtx.startLine}`;
            if (inspectedLlmScopes.has(scopeKey)) continue;
            inspectedLlmScopes.add(scopeKey);

            let previousAttemptError: string | undefined;
            for (let attempt = 0; attempt < 2; attempt++) {
              let llmBugs: BugCandidateRepro[] = [];
              try {
                llmBugs = await options.bugReproProposer({
                  filePath: gap.filePath,
                  line: gap.line,
                  functionSnippet: fnCtx.snippet,
                  survivingMutantDescription: gap.description,
                  prIntent: options.prIntent,
                  crossFileContext,
                  previousAttemptError
                });
              } catch {
                break;
              }
              if (llmBugs.length === 0) break;

              let repairableErr: string | undefined;
              let provedAny = false;
              for (const cand of llmBugs) {
                const detail = await executeAndVerifyBugReproDetailed({
                  workerDir: pool[0]!.dir,
                  candidate: cand,
                  pyBin,
                  timeoutMs: perMutantTimeoutMs,
                  extraEnv
                });
                if (detail.proven) {
                  pushProvenBug(detail.proven);
                  provedAny = true;
                } else if (detail.brokenReproError && !repairableErr) {
                  repairableErr = detail.brokenReproError;
                }
              }
              if (provedAny || !repairableErr) break;
              previousAttemptError = repairableErr;
            }
          }
        }

        // 2D. Mechanically Verified 1-Click Fix Synthesis (`VERIFIED_FIX`) — propose in parallel, verify sequentially on isolated mirror
        if (options.fixProposer && provenProductionBugs.length > 0) {
          const bugsToFix = provenProductionBugs.slice(0, 3);
          const proposedFixes = await Promise.all(
            bugsToFix.map(async (bug) => {
              const origContent = changedFilesContent[bug.filePath];
              if (!origContent) return { bug, proposed: null as ProposedBugFix | null };
              try {
                const proposed = await options.fixProposer!({
                  bug,
                  fileContent: origContent,
                  prIntent: options.prIntent,
                  crossFileContext
                });
                return { bug, proposed };
              } catch {
                return { bug, proposed: null as ProposedBugFix | null };
              }
            })
          );
          for (const { bug, proposed } of proposedFixes) {
            if (!proposed) continue;
            const origContent = changedFilesContent[bug.filePath];
            if (!origContent) continue;
            try {
              const verified = await verifyProposedBugFix({
                workerDir: pool[0]!.dir,
                bug,
                proposedFix: proposed,
                origContent,
                testBinary,
                testArgs,
                pyBin,
                timeoutMs: perMutantTimeoutMs,
                extraEnv: worker0Env
              });
              if (verified) {
                bug.verifiedFix = verified;
              }
            } catch {
              // Ignore transient fix verification failure
            }
          }
        }
        usageMetrics.verificationMs = Number(
          (usageMetrics.verificationMs + Math.max(0, performance.now() - tPhase2Start)).toFixed(1)
        );
      }
    } finally {
      await destroyReusableMirrorPool(pool);
    }

    const validFaults = evaluated.filter(
      (e) => e.status === 'KILLED' || e.status === 'SURVIVED' || e.status === 'TIMEOUT'
    );
    // Re-apply Coverage-Guided AMHR-KILLED dominance across all valid faults (including any Phase 2B gaps)
    {
      const killedSpans: Array<{ filePath: string; startLine: number; endLine: number }> = [];
      for (const e of validFaults) {
        if (e.id.startsWith('amhr_') && (e.status === 'KILLED' || e.status === 'TIMEOUT')) {
          const span = amhrSpanByFaultId[e.id];
          if (span) killedSpans.push(span);
        }
      }
      for (const e of validFaults) {
        if (e.status !== 'SURVIVED' || e.id.startsWith('amhr_')) continue;
        const origContent = changedFilesContent[e.filePath] ?? '';
        const covCheck = isMutantOnUncoveredDiffBranch({
          filePath: e.filePath,
          line: e.line,
          category: e.category,
          startOffset: e.startOffset,
          origContent,
          coverage: baselineCoverage
        });
        const lineText = origContent.split(/\r?\n/)[Math.max(0, e.line - 1)] ?? '';
        const isDirectReturnBoundary =
          e.description.includes('(relational_boundary)') && /^\s*return\b/.test(lineText);
        const isDirectReturnDegenerateArith =
          e.description.includes('(degenerate_arithmetic_probe)') && /^\s*return\b/.test(lineText);
        if (useCoverageGuidance && (covCheck.uncovered || isDirectReturnBoundary || isDirectReturnDegenerateArith)) {
          e.severity = 'high';
          continue;
        }
        if (
          killedSpans.length > 0 &&
          !e.suggestedTestVerified &&
          e.severity === 'high' &&
          killedSpans.some((s) => s.filePath === e.filePath && e.line >= s.startLine && e.line <= s.endLine)
        ) {
          e.severity = 'low';
        }
      }
    }
    const invalidSyntaxDiscardedCount = evaluated.filter((e) => e.status === 'INVALID_SYNTAX').length;
    const equivalentFilteredCount = validFaults.filter(
      (e) => e.status === 'SURVIVED' && e.equivalenceVerdict === 'EQUIVALENT_OR_COSMETIC'
    ).length;
    const killedCount = validFaults.filter((e) => e.status === 'KILLED').length;
    const timeoutCount = validFaults.filter((e) => e.status === 'TIMEOUT').length;
    const rawProvenUncaught = validFaults.filter(
      (e) => e.status === 'SURVIVED' && e.equivalenceVerdict === 'REAL_GAP'
    );
    const { deduplicated: provenUncaughtFaults, suppressedCount: duplicatesSuppressedCount } =
      deduplicateProvenFaults(rawProvenUncaught);

    let appliedTestsFilePath: string | undefined;
    if (options.applyVerifiedTests && provenUncaughtFaults.some((f) => f.suggestedTestVerified)) {
      appliedTestsFilePath = await applyVerifiedTestsToWorkspace({
        projectRoot: root,
        verifiedFaults: provenUncaughtFaults,
        testBinary,
        testArgs,
        suggestedTestDir,
        timeoutMs: perMutantTimeoutMs,
        extraEnv
      });
    }

    const effectiveDenominator = Math.max(0, validFaults.length - equivalentFilteredCount);
    const effectiveKillScore =
      effectiveDenominator > 0
        ? Number(((killedCount + timeoutCount) / effectiveDenominator).toFixed(4))
        : baselinePassed
          ? 1
          : 0;

    const passedGate = baselinePassed && effectiveKillScore >= minKill && provenProductionBugs.length === 0;

    const tally = (src: ProposedSemanticFault['source']) => {
      const sub = validFaults.filter((e) => e.source === src);
      return {
        evaluated: sub.length,
        killed: sub.filter((e) => e.status === 'KILLED' || e.status === 'TIMEOUT').length,
        provenSurvivors: sub.filter((e) => e.status === 'SURVIVED' && e.equivalenceVerdict === 'REAL_GAP').length
      };
    };

    const verifiedRegressionTestsCount = provenUncaughtFaults.filter((f) => f.suggestedTestVerified).length;
    const verifiedFixesCount = provenProductionBugs.filter((b) => Boolean(b.verifiedFix)).length;
    const totalDurationMs = Number((performance.now() - tStart).toFixed(1));
    const githubReview = buildGitHubPullReviewPayload({
      provenProductionBugs,
      provenUncaughtFaults,
      testRunnerLabel,
      totalDurationMs,
      maxInlineComments: options.maxInlineComments,
      targetFilesCount: targetFiles.length,
      validFaultsEvaluated: validFaults.length,
      killedCount: killedCount + timeoutCount,
      effectiveKillScore,
      usageMetrics
    });

    const reportWithoutMd = {
      engine: 'conclave-ach-hybrid-v2' as const,
      projectRoot: root,
      diffBaseRef,
      advisory,
      testRunnerLabel,
      targetFiles,
      baselineTestsPassed: baselinePassed,
      baselineDurationMs,
      baselineRecoveredWithNoConftest: baselineRecoveredWithNoConftest || undefined,
      baselineFailureReason,
      reusableWorkersCreated: poolSize,
      usedWarmPythonRunner,
      usedWarmVitestRunner,
      usedWarmJestRunner,
      crossFileSymbolsResolved: crossFilePack.exportedOrChangedSymbols.length,
      validFaultsEvaluated: validFaults.length,
      invalidSyntaxDiscardedCount,
      equivalentFilteredCount,
      duplicatesSuppressedCount,
      killedCount,
      timeoutCount,
      provenUncaughtFaults,
      provenProductionBugs,
      verifiedFixesCount,
      githubReview,
      appliedTestsFilePath,
      verifiedRegressionTestsCount,
      effectiveKillScore,
      minKillScoreThreshold: minKill,
      passedGate,
      exitSuccess: advisory ? baselinePassed : passedGate,
      breakdownBySource: {
        llmAch: tally('llm_ach'),
        builtinSemantic: tally('builtin_semantic'),
        syntacticAst: tally('syntactic_ast')
      },
      allEvaluatedFaults: evaluated,
      usageMetrics,
      totalDurationMs
    };

    const proofSha256 = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          diffBaseRef,
          targetFiles,
          effectiveKillScore,
          provenUncaughtIds: provenUncaughtFaults.map((f) => `${f.filePath}:${f.line}:${f.category}`),
          provenBugIds: provenProductionBugs.map((b) => `${b.filePath}:${b.line}:${b.bugClass}`)
        })
      )
      .digest('hex');

    let inTotoAttestation: AchInTotoAttestation | undefined;
    let inTotoAttestationPath: string | undefined;
    if (options.emitInTotoAttestation) {
      inTotoAttestation = signAchInTotoAttestation(
        {
          engine: reportWithoutMd.engine,
          diffBaseRef: reportWithoutMd.diffBaseRef,
          testRunnerLabel: reportWithoutMd.testRunnerLabel,
          baselineTestsPassed: reportWithoutMd.baselineTestsPassed,
          effectiveKillScore: reportWithoutMd.effectiveKillScore,
          minKillScoreThreshold: reportWithoutMd.minKillScoreThreshold,
          passedGate: reportWithoutMd.passedGate,
          advisory: reportWithoutMd.advisory,
          validFaultsEvaluated: reportWithoutMd.validFaultsEvaluated,
          provenUncaughtFaultsCount: reportWithoutMd.provenUncaughtFaults.length,
          provenProductionBugsCount: reportWithoutMd.provenProductionBugs.length,
          verifiedRegressionTestsCount: reportWithoutMd.verifiedRegressionTestsCount,
          equivalentFilteredCount: reportWithoutMd.equivalentFilteredCount,
          invalidSyntaxDiscardedCount: reportWithoutMd.invalidSyntaxDiscardedCount
        },
        changedFilesContent,
        options.attestationOptions
      );
      const outPath =
        typeof options.emitInTotoAttestation === 'string'
          ? path.resolve(root, options.emitInTotoAttestation)
          : path.join(root, '.conclave', 'ach-attestation.intoto.json');
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await fs.writeFile(outPath, JSON.stringify(inTotoAttestation, null, 2) + '\n', 'utf8');
      inTotoAttestationPath = outPath;
    }

    const fullReport: AchDiffCheckReport = {
      ...reportWithoutMd,
      proofSha256,
      inTotoAttestation,
      inTotoAttestationPath,
      markdownComment: ''
    };
    fullReport.markdownComment = formatAchReportMarkdown(fullReport);
    return fullReport;
    });
  }
}
