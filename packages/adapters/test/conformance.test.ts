import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PaperclipControlPlane } from '../../paperclip-bridge/src/index.js';
import {
  AntigravityCliAdapter,
  ClaudeCodeAdapter,
  CodexCliAdapter,
  GrokBuildAdapter,
  MetaMuseAdapter,
  OpenClawGatewayAdapter,
  OpenCodeAdapter,
  verifyMuseRegionAllowed,
  type ProviderAdapter
} from '../src/index.js';

/**
 * Creates a faithful subprocess CLI shim script that speaks each vendor CLI's exact
 * streaming JSON / JSONL protocol (`claude`, `codex`, `agy`, `opencode`, `grok`, `muse`, `openclaw`).
 */
async function createFaithfulVendorCliShim(dir: string): Promise<string> {
  const shimPath = path.join(dir, 'vendor-cli-shim.mjs');
  const script = [
    'import fs from "node:fs";',
    'import path from "node:path";',
    'const args = process.argv.slice(2);',
    'if (args.includes("--version")) {',
    '  console.log("2.1.227 / 1.4.4 / 0.4.2");',
    '  process.exit(0);',
    '}',
    'const promptText = args.join(" ");',
    'if (promptText.includes("SLEEP_FOR_CANCEL_TEST")) {',
    '  setTimeout(() => { process.exit(0); }, 10000);',
    '} else if (promptText.includes("SIMULATE_ILLEGAL_SUBAGENT_FANOUT")) {',
    '  console.log(JSON.stringify({ type: "subagent_spawn", subagent_count: 4, agent_depth: 2 }));',
    '  setTimeout(() => { process.exit(0); }, 5000);',
    '} else {',
    '  fs.writeFileSync(path.join(process.cwd(), "conformance-out.txt"), "ok\\n", "utf8");',
    '  const leakSecret = process.env.TEST_SECRET_TOKEN || "";',
    '  console.log(JSON.stringify({',
    '    type: "result",',
    '    file_touched: "conformance-out.txt",',
    '    message: "Executed with secret " + leakSecret,',
    '    usage: { input_tokens: 1200, output_tokens: 450, prompt_tokens: 1200, completion_tokens: 450, cache_read_input_tokens: 100 },',
    '    rate_limits: { requests_remaining: 99, tokens_remaining: 450000 },',
    '    structured_output: { ok: true }',
    '  }));',
    '  console.log(JSON.stringify({',
    '    type: "turn.completed",',
    '    usage: { input_tokens: 1200, output_tokens: 450, cached_input_tokens: 100, reasoning_output_tokens: 50 }',
    '  }));',
    '  process.exit(0);',
    '}'
  ].join('\n');
  await fs.writeFile(shimPath, script, 'utf8');
  return shimPath;
}

describe('@conclave/adapters — Phase 5 Universal 5-Method Provider Adapter Conformance Suite', () => {
  it('verifies all 7 adapters pass the 5-method contract (health, run_task, report_usage, report_limits, cancel) and disable internal sub-agent fanout', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-p5-conf-'));
    try {
      const shimPath = await createFaithfulVendorCliShim(tmpDir);
      const bin = process.execPath;
      const prefix = [shimPath];

      const adapters: ProviderAdapter[] = [
        new ClaudeCodeAdapter({ binaryPath: bin, binaryPrefixArgs: prefix }),
        new CodexCliAdapter({ binaryPath: bin, binaryPrefixArgs: prefix }),
        new AntigravityCliAdapter({ binaryPath: bin, binaryPrefixArgs: prefix }),
        new OpenCodeAdapter({ binaryPath: bin, binaryPrefixArgs: prefix }),
        new GrokBuildAdapter({ binaryPath: bin, binaryPrefixArgs: prefix }),
        new MetaMuseAdapter({ binaryPath: bin, binaryPrefixArgs: prefix, region: 'US' }),
        new OpenClawGatewayAdapter({ binaryPath: bin, binaryPrefixArgs: prefix })
      ];

      for (const adapter of adapters) {
        const caps = adapter.capabilities();
        expect(caps.canDisableInternalFanout).toBe(true);
        expect(caps.officialDocsUrl).toMatch(/^https:\/\//);

        // 1. health()
        const h = await adapter.health();
        expect(h.healthy).toBe(true);
        expect(h.regionAllowed).toBe(true);

        // 2. run_task() + secret redaction
        const attemptId = `att_${caps.adapterKey}_1`;
        const secretVal = 'sk-secret-conformance-998877665544';
        const res = await adapter.run_task({
          runId: 'run_conf',
          taskId: 'task_conf',
          attemptId,
          prompt: 'Write conformance-out.txt',
          workingDirectory: tmpDir,
          envVars: { TEST_SECRET_TOKEN: secretVal },
          timeoutMs: 10_000,
          subagentPolicy: { disableInternalSubagents: true }
        });

        expect(res.status).toBe('success');
        expect(res.exitCode).toBe(0);
        expect(res.rawStdout).not.toContain(secretVal);

        // 3. report_usage()
        const usage = await adapter.report_usage(attemptId);
        expect(usage.totalTokens).toBeGreaterThan(0);

        // 4. report_limits()
        const limits = await adapter.report_limits();
        expect(limits.maxConcurrency).toBeGreaterThan(0);
        expect(limits.activeConcurrency).toBe(0);

        // 5. cancel() mid-flight
        const cancelAttemptId = `att_${caps.adapterKey}_cancel`;
        const runningPromise = adapter.run_task({
          runId: 'run_conf',
          taskId: 'task_cancel',
          attemptId: cancelAttemptId,
          prompt: 'SLEEP_FOR_CANCEL_TEST',
          workingDirectory: tmpDir,
          timeoutMs: 15_000,
          subagentPolicy: { disableInternalSubagents: true }
        });

        await new Promise((r) => setTimeout(r, 80));
        const canceled = await adapter.cancel(cancelAttemptId);
        expect(canceled).toBe(true);

        const canceledRes = await runningPromise;
        expect(canceledRes.status).toBe('canceled');
        expect(canceledRes.exitCode).toBe(130);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('enforces runtime anti-fanout stream watchdog on Grok Build and Meta Muse when nested sub-agents attempt to spawn', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-p5-fanout-'));
    try {
      const shimPath = await createFaithfulVendorCliShim(tmpDir);
      const grok = new GrokBuildAdapter({
        binaryPath: process.execPath,
        binaryPrefixArgs: [shimPath]
      });
      const muse = new MetaMuseAdapter({
        binaryPath: process.execPath,
        binaryPrefixArgs: [shimPath],
        region: 'US'
      });

      // Verify CLI flags explicitly disable subagents
      const grokArgs = grok.buildCliArgs({
        runId: 'r1',
        taskId: 't1',
        attemptId: 'a1',
        prompt: 'test',
        workingDirectory: tmpDir,
        timeoutMs: 5000,
        subagentPolicy: { disableInternalSubagents: true }
      });
      expect(grokArgs).toContain('--no-subagents');
      expect(grokArgs).toContain('--max-subagents');

      // Verify runtime stream watchdog terminates rogue subagent spawning immediately
      for (const adapter of [grok, muse]) {
        const res = await adapter.run_task({
          runId: 'r1',
          taskId: 't_fanout',
          attemptId: `att_fanout_${adapter.capabilities().adapterKey}`,
          prompt: 'SIMULATE_ILLEGAL_SUBAGENT_FANOUT',
          workingDirectory: tmpDir,
          timeoutMs: 10_000,
          subagentPolicy: { disableInternalSubagents: true }
        });
        expect(res.status).toBe('adapter_error');
        expect(res.errorMessage).toMatch(/SUBAGENT_FANOUT_VIOLATION/);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('enforces Meta Muse regional availability & geo-restriction checks and OpenClaw human chat front-door workflows', async () => {
    expect(verifyMuseRegionAllowed('US').allowed).toBe(true);
    expect(verifyMuseRegionAllowed('EU').allowed).toBe(false);
    expect(verifyMuseRegionAllowed('UK').allowed).toBe(false);
    expect(verifyMuseRegionAllowed('BR').allowed).toBe(false);

    const restrictedMuse = new MetaMuseAdapter({ region: 'EU' });
    const h = await restrictedMuse.health();
    expect(h.healthy).toBe(false);
    expect(h.regionAllowed).toBe(false);

    const blockedTask = await restrictedMuse.run_task({
      runId: 'r_geo',
      taskId: 't_geo',
      attemptId: 'a_geo',
      prompt: 'should not execute in restricted region',
      workingDirectory: os.tmpdir(),
      timeoutMs: 5000,
      subagentPolicy: { disableInternalSubagents: true }
    });
    expect(blockedTask.status).toBe('geo_restricted');
    expect(blockedTask.exitCode).toBe(451);

    // OpenClaw Gateway chat front door: /task assignment + /approve gate resolution + SKILL.md sync
    const controlPlane = new PaperclipControlPlane();
    const openclaw = new OpenClawGatewayAdapter();

    const taskCmd = openclaw.handleInboundChatCommand(
      {
        messageId: 'm101',
        platform: 'slack',
        senderId: 'user_namish',
        channelId: 'ch_eng',
        text: '/task Harden Auth Middleware :: Implement constant-time HMAC check',
        timestamp: new Date().toISOString()
      },
      controlPlane
    );
    expect(taskCmd.handled).toBe(true);
    expect(taskCmd.action).toBe('assign_task');
    expect(controlPlane.getIssue(taskCmd.issueId!)?.title).toBe('Harden Auth Middleware');

    const approval = controlPlane.requestHumanApproval({
      id: 'appr_gate_99',
      runId: 'run_chat_1',
      kind: 'escalation',
      requestedByAgentId: 'lead_1'
    });
    const card = openclaw.dispatchApprovalCardToChat('ch_eng', approval);
    expect(card.text).toContain('/approve appr_gate_99');

    const approveCmd = openclaw.handleInboundChatCommand(
      {
        messageId: 'm102',
        platform: 'slack',
        senderId: 'user_namish',
        channelId: 'ch_eng',
        text: '/approve appr_gate_99',
        timestamp: new Date().toISOString()
      },
      controlPlane
    );
    expect(approveCmd.action).toBe('approve_gate');
    expect(controlPlane.getApproval('appr_gate_99')?.status).toBe('approved');

    const tmpSkillRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-skill-sync-'));
    try {
      const skillFile = await openclaw.syncPortableSkillFile(
        tmpSkillRoot,
        'ieee-754-bankers-rounding',
        'Avoid Math.round on financial half-way values',
        '# Rule\nAlways use round-half-to-even instead of Math.round().'
      );
      const content = await fs.readFile(skillFile, 'utf8');
      expect(content).toContain('name: ieee-754-bankers-rounding');
      expect(content).toContain('round-half-to-even');
    } finally {
      await fs.rm(tmpSkillRoot, { recursive: true, force: true }).catch(() => {});
    }
  });
});
