import { describe, expect, it } from 'vitest';
import {
  AntigravityCliAdapter,
  ClaudeCodeAdapter,
  CodexCliAdapter,
  type TaskInput
} from '../src/index.js';

const baseTaskInput: TaskInput = {
  runId: 'run_01',
  taskId: 'task_01',
  attemptId: 'att_01',
  prompt: 'Implement calculateInvoiceTotal',
  workingDirectory: process.cwd(),
  timeoutMs: 45000,
  maxBudgetUsd: 0.25,
  effort: 'high',
  outputSchema: {
    type: 'object',
    properties: { summary: { type: 'string' } },
    required: ['summary']
  },
  subagentPolicy: {
    disableInternalSubagents: true
  }
};

describe('@conclave/adapters — CLI Flag Generation & Stream Parsing', () => {
  it('ClaudeCodeAdapter enforces --bare, stream-json, and --disallowedTools "Agent,Task"', () => {
    const adapter = new ClaudeCodeAdapter({ defaultModel: 'sonnet' });
    const args = adapter.buildCliArgs(baseTaskInput);

    expect(args).toContain('-p');
    expect(args).toContain('--bare');
    expect(args).toContain('stream-json');
    expect(args).toContain('--no-session-persistence');
    expect(args).toContain('--disallowedTools');
    expect(args).toContain('Agent,Task');
    expect(args).toContain('--max-budget-usd');
    expect(args).toContain('0.25');

    const streamSample = [
      JSON.stringify({ type: 'system', subtype: 'init' }),
      JSON.stringify({
        type: 'result',
        usage: { input_tokens: 1200, output_tokens: 450, cache_read_input_tokens: 300 },
        structured_output: { summary: 'Done' }
      })
    ].join('\n');

    const parsed = adapter.parseStreamJsonOutput(streamSample);
    expect(parsed.usage.inputTokens).toBe(1200);
    expect(parsed.usage.outputTokens).toBe(450);
    expect(parsed.usage.cachedTokens).toBe(300);
    expect(parsed.structuredOutput).toEqual({ summary: 'Done' });
  });

  it('AntigravityCliAdapter detects soft-denied exit 0 gotcha from stderr', () => {
    const adapter = new AntigravityCliAdapter();
    const args = adapter.buildCliArgs(baseTaskInput);

    expect(args).toContain('-p');
    expect(args).toContain('--sandbox');
    expect(args).toContain('--print-timeout');
    expect(args).toContain('45s');

    // Exit code 0 with soft-denied notice in stderr must NOT be marked 'success'
    expect(
      adapter.classifyExitStatus(0, 'Warning: tool write_file was soft-denied by policy', false)
    ).toBe('soft_denied');
    expect(adapter.classifyExitStatus(0, '', false)).toBe('success');
  });

  it('CodexCliAdapter uses --sandbox workspace-write and parses turn.completed usage', () => {
    const adapter = new CodexCliAdapter();
    const args = adapter.buildCliArgs(baseTaskInput);

    expect(args[0]).toBe('exec');
    expect(args).toContain('--json');
    expect(args).toContain('workspace-write');
    expect(args).toContain('--ephemeral');
    expect(args).not.toContain('danger-full-access');

    const sampleJsonl = [
      JSON.stringify({ type: 'thread.started' }),
      JSON.stringify({
        type: 'turn.completed',
        usage: {
          input_tokens: 2000,
          output_tokens: 800,
          cached_input_tokens: 500,
          reasoning_output_tokens: 300
        }
      })
    ].join('\n');

    const usage = adapter.parseCodexJsonlUsage(sampleJsonl);
    expect(usage.inputTokens).toBe(2000);
    expect(usage.outputTokens).toBe(800);
    expect(usage.reasoningTokens).toBe(300);
    expect(usage.totalTokens).toBe(3100);
  });
});
