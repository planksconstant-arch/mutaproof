/**
 * `@conclave/check-diff` (`conclave-diff`) — Standalone CLI, Focused 1-Tool MCP Server,
 * & CI-Only Ed25519 `in-toto` Statement v1 Attestation Verifier.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  createLocalAgyAchProposer,
  createLocalAgyBugReproProposer,
  createLocalAgyEquivalenceJudge,
  createLocalAgyFixProposer,
  createLocalAgySurvivorTriageProposer,
  createOpenAiCompatibleAchProposer,
  createOpenAiCompatibleBugReproProposer,
  createOpenAiCompatibleEquivalenceJudge,
  createOpenAiCompatibleFixProposer,
  createOpenAiCompatibleSurvivorTriageProposer,
  SemanticAchDiffMutator,
  verifyAchInTotoAttestation
} from './ach-engine.js';
import {
  checkAirGapLlmUrl,
  evaluateEnterprisePolicy,
  loadEnterprisePolicy,
  renderSarif210,
  type ConclaveEnterprisePolicy
} from './policy-gate.js';

const args = process.argv.slice(2);

function readFlag(flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] && !args[idx + 1]!.startsWith('--') ? args[idx + 1] : undefined;
}

function collectPositionals(flagsWithValues: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const tok = args[i]!;
    if (flagsWithValues.has(tok)) {
      i++;
      continue;
    }
    if (tok.startsWith('--')) continue;
    out.push(tok);
  }
  return out;
}

function resolveLlmHooks(overrides: { useLocalAgy?: boolean; llmUrl?: string; llmModel?: string } = {}) {
  const useLocalAgy = overrides.useLocalAgy ?? args.includes('--local-agy');
  const llmUrl =
    overrides.llmUrl ??
    readFlag('--llm-url') ??
    process.env.CONCLAVE_ACH_LLM_URL ??
    (process.env.OPENROUTER_API_KEY
      ? 'https://openrouter.ai/api/v1'
      : process.env.OPENAI_API_KEY
        ? 'https://api.openai.com/v1'
        : undefined);
  const llmModel =
    overrides.llmModel ??
    readFlag('--llm-model') ??
    process.env.CONCLAVE_ACH_LLM_MODEL ??
    (useLocalAgy
      ? 'gemini-4-hydrogen-low'
      : process.env.OPENROUTER_API_KEY
        ? 'deepseek/deepseek-chat'
        : 'gpt-4o-mini');
  const llmKey = process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY;
  const llmCfg = llmUrl ? { baseUrl: llmUrl, apiKey: llmKey, model: llmModel } : undefined;

  return {
    llmProposer: useLocalAgy
      ? createLocalAgyAchProposer(llmModel)
      : llmCfg
        ? createOpenAiCompatibleAchProposer(llmCfg)
        : undefined,
    equivalenceJudge: useLocalAgy
      ? createLocalAgyEquivalenceJudge(llmModel)
      : llmCfg
        ? createOpenAiCompatibleEquivalenceJudge(llmCfg)
        : undefined,
    survivorTriageProposer: useLocalAgy
      ? createLocalAgySurvivorTriageProposer(llmModel)
      : llmCfg
        ? createOpenAiCompatibleSurvivorTriageProposer(llmCfg)
        : undefined,
    bugReproProposer: useLocalAgy
      ? createLocalAgyBugReproProposer(llmModel)
      : llmCfg
        ? createOpenAiCompatibleBugReproProposer(llmCfg)
        : undefined,
    fixProposer: useLocalAgy
      ? createLocalAgyFixProposer(llmModel)
      : llmCfg
        ? createOpenAiCompatibleFixProposer(llmCfg)
        : undefined
  };
}

function startFocusedMcpServer(workspaceRoot: string): void {
  const mutator = new SemanticAchDiffMutator();
  const toolDef = {
    name: 'conclave_check_diff',
    description:
      'Open-Source ACH Hybrid Diff Check ("Verify, Don\'t Opine"): inject semantic behavioral faults + AST diff mutants into an isolated reusable worker mirror (with warm Python pytest & warm Vitest vmThreads runners), filter syntax-invalid & equivalent mutants, mechanically verify proposed regression tests, detect mechanically reproducible latent bugs on unmodified code, and return ONLY proven findings. Call before claiming a coding task is complete.',
    inputSchema: {
      type: 'object',
      properties: {
        diffBaseRef: { type: 'string', description: 'Git base ref (default: HEAD)' },
        targetFiles: { type: 'array', items: { type: 'string' }, description: 'Optional relative files to check' },
        prIntent: { type: 'string', description: 'Brief summary of what this change is intended to fix/implement' },
        testBinary: { type: 'string', description: 'Optional explicit test binary (auto-detected if omitted)' },
        testArgs: { type: 'array', items: { type: 'string' }, description: 'Optional explicit test arguments' },
        minKillScore: { type: 'number', description: 'Minimum non-equivalent kill score (default: 0.75)' },
        advisory: { type: 'boolean', description: 'Advisory non-blocking mode (default: true)' },
        applyVerifiedTests: { type: 'boolean', description: 'Auto-write verified regression tests with rollback guard' },
        detectLatentBugs: { type: 'boolean', description: 'Probe surviving branches for mechanically proven production bugs (default: true)' },
        maxSemanticFaults: { type: 'number' },
        maxAstMutants: { type: 'number' }
      }
    }
  };

  let buffer = Buffer.alloc(0);
  let queue: Promise<void> = Promise.resolve();

  const writeResp = (resp: unknown, useContentLength: boolean): void => {
    const json = JSON.stringify(resp);
    if (useContentLength) {
      process.stdout.write(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const handleReq = async (req: {
    id?: string | number | null;
    method?: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
  }) => {
    const id = req.id ?? null;
    if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') return null;
    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'conclave-check-diff', version: '2.0.0' }
        }
      };
    }
    if (req.method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: [toolDef] } };
    }
    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      if (params.name !== 'conclave_check_diff') {
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${params.name}` } };
      }
      const a = params.arguments ?? {};
      const { llmProposer, equivalenceJudge, survivorTriageProposer, bugReproProposer, fixProposer } = resolveLlmHooks();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: workspaceRoot,
        diffBaseRef: typeof a.diffBaseRef === 'string' ? a.diffBaseRef : 'HEAD',
        targetFiles: Array.isArray(a.targetFiles) ? (a.targetFiles as string[]) : undefined,
        prIntent: typeof a.prIntent === 'string' ? a.prIntent : undefined,
        testBinary: typeof a.testBinary === 'string' ? a.testBinary : undefined,
        testArgs: Array.isArray(a.testArgs) ? (a.testArgs as string[]) : undefined,
        minKillScoreThreshold: typeof a.minKillScore === 'number' ? a.minKillScore : 0.75,
        advisory: typeof a.advisory === 'boolean' ? a.advisory : true,
        applyVerifiedTests: typeof a.applyVerifiedTests === 'boolean' ? a.applyVerifiedTests : false,
        detectLatentBugs: typeof a.detectLatentBugs === 'boolean' ? a.detectLatentBugs : true,
        maxSemanticFaults: typeof a.maxSemanticFaults === 'number' ? a.maxSemanticFaults : 6,
        maxAstMutants: typeof a.maxAstMutants === 'number' ? a.maxAstMutants : 10,
        llmProposer,
        equivalenceJudge,
        survivorTriageProposer,
        bugReproProposer,
        fixProposer
      });
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(report, null, 2) }]
        }
      };
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  };

  const enqueue = (raw: string, useContentLength: boolean): void => {
    queue = queue.then(async () => {
      try {
        const resp = await handleReq(JSON.parse(raw));
        if (resp) writeResp(resp, useContentLength);
      } catch (err) {
        writeResp({ jsonrpc: '2.0', id: null, error: { code: -32700, message: String(err) } }, useContentLength);
      }
    });
  };

  process.stdin.on('data', (chunk: Buffer | string) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')]);
    while (buffer.length > 0) {
      const head = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8');
      if (/^Content-Length:/i.test(head)) {
        const sep = buffer.indexOf('\r\n\r\n');
        if (sep === -1) return;
        const m = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, sep).toString('utf8'));
        if (!m) {
          buffer = buffer.subarray(sep + 4);
          continue;
        }
        const len = Number(m[1]);
        if (buffer.length < sep + 4 + len) return;
        const body = buffer.subarray(sep + 4, sep + 4 + len).toString('utf8');
        buffer = buffer.subarray(sep + 4 + len);
        enqueue(body, true);
        continue;
      }
      const nl = buffer.indexOf(0x0a);
      if (nl === -1) return;
      const line = buffer.subarray(0, nl).toString('utf8').trim();
      buffer = buffer.subarray(nl + 1);
      if (line) enqueue(line, false);
    }
  });
}

function parseTestCommandString(raw: string): { binary: string; args: string[] } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  if (tokens.length === 0) return null;

  // Handle unquoted Windows paths with spaces (e.g. `C:\Program Files\nodejs\node.exe --test ...`)
  if (!fs.existsSync(tokens[0]!) && tokens.length > 1) {
    for (let k = 2; k <= Math.min(tokens.length, 5); k++) {
      const candidate = tokens.slice(0, k).join(' ');
      if (fs.existsSync(candidate)) {
        return { binary: candidate, args: tokens.slice(k) };
      }
    }
  }

  return { binary: tokens[0]!, args: tokens.slice(1) };
}

async function main(): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      [
        'conclave-diff — Open-Source ACH Hybrid Diff Check ("Verify, Don\'t Opine")',
        '',
        'Usage:',
        '  conclave-diff [--diff HEAD] [--test "<cmd>"] [--intent "<summary>"] [--markdown] [--enforce] [--apply-tests] [--attest [path]] [--local-agy] [files...]',
        '  conclave-diff --verify-attestation <file.intoto.json> [--trusted-key <pub.pem>]',
        '  conclave-diff --mcp [--workspace <dir>]     Start focused 1-tool MCP server (`conclave_check_diff`)',
        '',
        'Options:',
        '  --diff <ref>          Git base ref (default: HEAD)',
        '  --test "<cmd>"        Explicit test command (auto-detects pytest / vitest / node --test / go test / cargo test)',
        '  --e2e-cmd "<cmd>"     Optional local E2E/Playwright smoke command run alongside unit baseline & fix verification',
        '  --app-cmd "<cmd>"     Optional full-stack app start command (uses PORT env) for headless Chrome CDP differential E2E verification',
        '  --app-routes "<csv>"  Comma-separated routes for --app-cmd browser verification (default: /)',
        '  --app-auth-header <h> Optional auth header (e.g. "Authorization: Bearer ..." or "Cookie: sid=...") for Chrome CDP',
        '  --policy <file.json>  Optional enterprise policy JSON (failOnProvenBugs, minMutationKillRate, requireCiAttestation, airGapped)',
        '  --air-gapped          Enforce strict air-gap egress policy (blocks non-localhost LLM URLs unless allowlisted in --policy)',
        '  --sarif <file.sarif>  Write OASIS SARIF 2.1.0 security report (proven bugs + verified gaps only) for GitHub Code Scanning',
        '  --intent "<text>"     PR / commit description for domain-aware semantic faults',
        '  --llm-url <url>       OpenAI-compatible endpoint (OpenAI, OpenRouter, local Ollama http://127.0.0.1:11434/v1)',
        '  --llm-model <id>      Model name for ACH semantic fault generation, equivalence triage, and bug repros',
        '  --local-agy           Use local Antigravity CLI (`agy`) for zero-API-key LLM ACH faults & equivalence triage',
        '  --apply-tests         Write mechanically verified regression tests into workspace & verify full test suite passes',
        '  --no-bug-probes       Disable latent production-bug repro verification on diff & surviving branches',
        '  --no-fuzz             Disable active edge-case fuzzer & differential Dodgy-Diff JiTTests',
        '  --max-comments <N>    Noise-budget cap for inline GitHub PR review comments (default: 3)',
        '  --github-review-json  Output ready-to-POST GitHub Pull Request inline review JSON (with 1-click suggestion blocks)',
        '  --attest [path]       Emit CI-only Ed25519-signed in-toto Statement v1 JSON (requires CI=true + CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM)',
        '  --min-kill <0..1>     Minimum non-equivalent kill score (default: 0.75)',
        '  --enforce             Exit non-zero when effective kill score < --min-kill or a proven bug is found (default: advisory)',
        '  --markdown            Output collapsible GitHub PR Markdown comment instead of JSON'
      ].join('\n')
    );
    return;
  }

  if (args.includes('--verify-attestation')) {
    const file = readFlag('--verify-attestation');
    if (!file) {
      console.error('Usage: conclave-diff --verify-attestation <file.intoto.json> [--trusted-key <pub.pem>]');
      process.exit(1);
    }
    const att = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    const keyPath = readFlag('--trusted-key');
    const trustedPublicKeyPem = keyPath ? fs.readFileSync(path.resolve(keyPath), 'utf8') : undefined;
    const verdict = verifyAchInTotoAttestation(att, { trustedPublicKeyPem });
    console.log(JSON.stringify(verdict, null, 2));
    process.exit(verdict.valid ? 0 : 2);
  }

  if (args.includes('--mcp')) {
    const ws = path.resolve(readFlag('--workspace') ?? process.cwd());
    startFocusedMcpServer(ws);
    return;
  }

  const diffBaseRef = readFlag('--diff') ?? 'HEAD';
  const testCmdRaw = readFlag('--test');
  const prIntent = readFlag('--intent');
  const minKill = Number(readFlag('--min-kill') ?? 0.75);
  const maxSemantic = Number(readFlag('--max-semantic') ?? 6);
  const maxAst = Number(readFlag('--max-ast') ?? 10);
  const concurrency = Number(readFlag('--concurrency') ?? 2);
  const timeBudgetMsRaw = readFlag('--time-budget-ms');
  const timeBudgetMs = timeBudgetMsRaw ? Number(timeBudgetMsRaw) : undefined;
  const e2eCmd = readFlag('--e2e-cmd');
  const appCmd = readFlag('--app-cmd');
  const appRoutesRaw = readFlag('--app-routes');
  const appRoutes = appRoutesRaw
    ? appRoutesRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;
  const appAuthHeader = readFlag('--app-auth-header');
  const policyPath = readFlag('--policy');
  const sarifPath = readFlag('--sarif');
  const airGappedFlag = args.includes('--air-gapped');
  const enforce = args.includes('--enforce');
  const asMarkdown = args.includes('--markdown');
  const asGitHubReview = args.includes('--github-review-json');
  const noAst = args.includes('--no-ast');
  const noBugProbes = args.includes('--no-bug-probes');
  const noFuzz = args.includes('--no-fuzz');
  const deepLlm = args.includes('--deep-llm');
  const maxComments = Number(readFlag('--max-comments') ?? 3);
  const applyTests = args.includes('--apply-tests');
  const emitAttest = args.includes('--attest') ? (readFlag('--attest') ?? true) : false;

  const targetFiles = collectPositionals(
    new Set([
      '--diff',
      '--test',
      '--intent',
      '--min-kill',
      '--max-semantic',
      '--max-ast',
      '--max-comments',
      '--concurrency',
      '--time-budget-ms',
      '--e2e-cmd',
      '--app-cmd',
      '--app-routes',
      '--app-auth-header',
      '--policy',
      '--sarif',
      '--llm-url',
      '--llm-model',
      '--workspace',
      '--attest'
    ])
  );

  let testBinary: string | undefined;
  let testArgs: string[] | undefined;
  if (testCmdRaw) {
    const parsedCmd = parseTestCommandString(testCmdRaw);
    if (parsedCmd) {
      testBinary = parsedCmd.binary;
      testArgs = parsedCmd.args;
    }
  }

  let policy: ConclaveEnterprisePolicy | undefined;
  if (policyPath) {
    policy = await loadEnterprisePolicy(path.resolve(policyPath));
  }
  if (airGappedFlag) {
    policy = { ...(policy ?? {}), airGapped: true };
  }
  const effectiveLlmUrl = readFlag('--llm-url') ?? process.env.CONCLAVE_ACH_LLM_URL;
  if (policy) {
    const airGapCheck = checkAirGapLlmUrl(effectiveLlmUrl, policy);
    if (!airGapCheck.allowed) {
      console.error(airGapCheck.reason);
      process.exit(2);
    }
  }

  const { llmProposer, equivalenceJudge, survivorTriageProposer, bugReproProposer, fixProposer } = resolveLlmHooks();
  const mutator = new SemanticAchDiffMutator();
  const report = await mutator.runHybridDiffCheck({
    projectRoot: process.cwd(),
    diffBaseRef,
    targetFiles: targetFiles.length > 0 ? targetFiles : undefined,
    prIntent,
    testBinary,
    testArgs,
    includeSyntacticAst: !noAst,
    detectLatentBugs: !noBugProbes,
    enableActiveFuzzer: !noFuzz,
    deepLlmProposer: deepLlm,
    maxInlineComments: maxComments,
    minKillScoreThreshold: minKill,
    advisory: !enforce,
    applyVerifiedTests: applyTests,
    emitInTotoAttestation: emitAttest,
    maxSemanticFaults: maxSemantic,
    maxAstMutants: maxAst,
    concurrency,
    timeBudgetMs,
    e2eCmd,
    appCmd,
    appRoutes,
    appAuthHeader,
    llmProposer,
    equivalenceJudge,
    survivorTriageProposer,
    bugReproProposer,
    fixProposer
  });

  if (sarifPath) {
    const sarif = renderSarif210(report);
    fs.writeFileSync(path.resolve(sarifPath), JSON.stringify(sarif, null, 2) + '\n', 'utf8');
  }

  let finalExitOk = report.exitSuccess;
  if (policy) {
    const evalRes = evaluateEnterprisePolicy(report, policy, { llmUrl: effectiveLlmUrl });
    if (!evalRes.passed) {
      console.error(evalRes.summary);
      finalExitOk = false;
    }
  }

  if (asGitHubReview) {
    console.log(JSON.stringify(report.githubReview, null, 2));
  } else if (asMarkdown) {
    console.log(report.markdownComment);
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
  process.exit(finalExitOk ? 0 : 2);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
