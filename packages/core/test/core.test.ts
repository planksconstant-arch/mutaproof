import { describe, expect, it } from 'vitest';
import {
  BudgetLedger,
  BudgetLimitExceededError,
  compileTaskDAG,
  globsOverlap,
  HashChainedAuditLog,
  ProviderExcludedError,
  SecretScanner,
  verifyDiffOwnership,
  verifyModuleBoundaries,
  buildPreRunDisclosureManifest,
  type TaskNode
} from '../src/index.js';

describe('@conclave/core — Contract-First DAG & Conflict Serialization (ADR-0006)', () => {
  it('runs non-overlapping tasks concurrently in the same wave and auto-serializes overlapping writeGlobs', () => {
    const tasks: TaskNode[] = [
      {
        id: 't_auth',
        title: 'Implement Auth Service',
        prompt: 'Write auth logic',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['src/auth/**/*.ts'],
        readOnlyGlobs: ['contract/**'],
        deps: []
      },
      {
        id: 't_billing',
        title: 'Implement Billing Service',
        prompt: 'Write billing logic',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['src/billing/**/*.ts'],
        readOnlyGlobs: ['contract/**'],
        deps: []
      },
      {
        id: 't_auth_middleware',
        title: 'Add Auth Rate Limiter',
        prompt: 'Update auth middleware',
        type: 'core_logic',
        depth: 1,
        // Overlaps with t_auth ('src/auth/**/*.ts')
        writeGlobs: ['src/auth/middleware.ts'],
        readOnlyGlobs: ['contract/**'],
        deps: []
      }
    ];

    const compiled = compileTaskDAG(tasks);
    expect(compiled.autoSerializedEdges).toHaveLength(1);
    expect(compiled.autoSerializedEdges[0]).toMatchObject({
      fromTaskId: 't_auth',
      toTaskId: 't_auth_middleware'
    });

    // Wave 0 should have t_auth and t_billing in parallel; Wave 1 has t_auth_middleware
    expect(compiled.waves).toEqual([
      ['t_auth', 't_billing'],
      ['t_auth_middleware']
    ]);
  });

  it('does NOT falsely serialize tasks with shared prefixes but disjoint file suffixes (e.g. *.service.ts vs *.test.ts)', () => {
    expect(globsOverlap('src/**/*.service.ts', 'src/**/*.test.ts')).toBe(false);
    expect(globsOverlap('src/*.controller.ts', 'src/*.repository.ts')).toBe(false);
    expect(globsOverlap('src/**/*.ts', 'src/auth/*.service.ts')).toBe(true);

    const tasks: TaskNode[] = [
      {
        id: 't_services',
        title: 'Write service implementations',
        prompt: 'Services',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['src/**/*.service.ts'],
        readOnlyGlobs: ['contract/**'],
        deps: []
      },
      {
        id: 't_tests',
        title: 'Write unit tests',
        prompt: 'Tests',
        type: 'test',
        depth: 1,
        writeGlobs: ['src/**/*.test.ts'],
        readOnlyGlobs: ['contract/**'],
        deps: []
      }
    ];

    const compiled = compileTaskDAG(tasks);
    expect(compiled.autoSerializedEdges).toHaveLength(0);
    expect(compiled.waves).toEqual([['t_services', 't_tests']]);
  });

  it('automatically infers symbol-level producer -> consumer dataflow dependencies and rejects duplicate symbol exports', () => {
    const tasks: TaskNode[] = [
      {
        id: 't_consumer',
        title: 'Consume TokenSigner',
        prompt: 'Use TokenSigner',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['src/consumer/**'],
        readOnlyGlobs: ['contract/**', 'src/producer/**'],
        importsSymbols: ['TokenSigner'],
        deps: []
      },
      {
        id: 't_producer',
        title: 'Produce TokenSigner',
        prompt: 'Export TokenSigner',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['src/producer/**'],
        readOnlyGlobs: ['contract/**'],
        exportsSymbols: ['TokenSigner'],
        deps: []
      }
    ];

    const compiled = compileTaskDAG(tasks);
    expect(compiled.waves).toEqual([['t_producer'], ['t_consumer']]);
    expect(compiled.autoSerializedEdges[0]?.reason).toMatch(/Symbol dataflow dependency/);

    // Duplicate symbol export collision
    expect(() =>
      compileTaskDAG([
        ...tasks,
        {
          id: 't_duplicate_producer',
          title: 'Duplicate TokenSigner',
          prompt: 'Collision',
          type: 'core_logic',
          depth: 1,
          writeGlobs: ['src/dup/**'],
          readOnlyGlobs: [],
          exportsSymbols: ['TokenSigner'],
          deps: []
        }
      ])
    ).toThrow(/Symbol export collision/);
  });

  it('enforces Single Owner Per Phase for shared config files (package.json, lockfiles, schemas)', () => {
    const tasksWithoutOwnerFlag: TaskNode[] = [
      {
        id: 't1',
        title: 'Edit package.json without ownership flag',
        prompt: 'Add dep',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['package.json'],
        readOnlyGlobs: [],
        deps: []
      }
    ];
    expect(() => compileTaskDAG(tasksWithoutOwnerFlag)).toThrow(/sharedConfigOwnerFor/);

    const twoOwnersSamePhase: TaskNode[] = [
      {
        id: 't1',
        title: 'Owner 1',
        prompt: 'Add dep 1',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['package.json'],
        readOnlyGlobs: [],
        sharedConfigOwnerFor: ['package.json'],
        deps: []
      },
      {
        id: 't2',
        title: 'Owner 2',
        prompt: 'Add dep 2',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['package.json'],
        readOnlyGlobs: [],
        sharedConfigOwnerFor: ['package.json'],
        deps: []
      }
    ];
    expect(() => compileTaskDAG(twoOwnersSamePhase)).toThrow(/Single owner per phase/i);
  });

  it('mechanically rejects diffs that modify contract/, files outside writeGlobs, illegal cross-worker imports, or shadowed contract symbols', () => {
    const task: TaskNode = {
      id: 't_ui',
      title: 'Build UI Component',
      prompt: 'Create button',
      type: 'ui',
      depth: 1,
      writeGlobs: ['src/ui/**/*.ts'],
      readOnlyGlobs: ['contract/**'],
      deps: []
    };

    const cleanCheck = verifyDiffOwnership(task, ['src/ui/Button.ts', 'src/ui/styles/theme.ts']);
    expect(cleanCheck.valid).toBe(true);

    const contractTamper = verifyDiffOwnership(task, ['src/ui/Button.ts', 'contract/api.openapi.yaml']);
    expect(contractTamper.valid).toBe(false);
    expect(contractTamper.violations[0]).toMatch(/read-only contract file/);

    const outOfBounds = verifyDiffOwnership(task, ['src/db/schema.ts']);
    expect(outOfBounds.valid).toBe(false);
    expect(outOfBounds.violations[0]).toMatch(/outside its allowed writeGlobs/);

    // Verify module boundaries & contract symbol non-shadowing
    const contractFiles = {
      'contract/types.ts': 'export const SIGNATURE_HEADER = "x-sig";\nexport interface UserDto { id: string; }\n'
    };

    const validBoundary = verifyModuleBoundaries(
      task,
      {
        'src/ui/Button.ts': 'import { SIGNATURE_HEADER } from "../../contract/types.js";\nexport const renderBtn = () => SIGNATURE_HEADER;\n'
      },
      contractFiles
    );
    expect(validBoundary.valid).toBe(true);

    const illegalCrossImport = verifyModuleBoundaries(
      task,
      {
        'src/ui/Button.ts': 'import { secretBilling } from "../billing/internal.js";\nexport const x = secretBilling;\n'
      },
      contractFiles
    );
    expect(illegalCrossImport.valid).toBe(false);
    expect(illegalCrossImport.violations[0]).toMatch(/Boundary violation/);

    const shadowedSymbol = verifyModuleBoundaries(
      task,
      {
        'src/ui/Button.ts': 'export const SIGNATURE_HEADER = "wrong-header";\n'
      },
      contractFiles
    );
    expect(shadowedSymbol.valid).toBe(false);
    expect(shadowedSymbol.violations[0]).toMatch(/Contract symbol shadowing/);
  });
});

describe('@conclave/core — Hierarchical Budget Ledger (ADR-0009)', () => {
  it('enforces hard depth <= 3, fan-out <= 4, and two-phase reservation/settlement', () => {
    const ledger = new BudgetLedger();
    ledger.createRootBudget('root', {
      maxTokens: 10000,
      maxCostUsd: 1.0,
      maxWallClockMs: 60000,
      maxDepth: 3,
      maxFanout: 2
    });

    ledger.spawnChildBudget('root', 'lead_1', 2, { maxTokens: 6000, maxCostUsd: 0.6 });
    ledger.spawnChildBudget('root', 'lead_2', 2, { maxTokens: 4000, maxCostUsd: 0.4 });

    // 3rd child exceeds maxFanout=2
    expect(() =>
      ledger.spawnChildBudget('root', 'lead_3', 2, { maxTokens: 1000, maxCostUsd: 0.1 })
    ).toThrow(BudgetLimitExceededError);

    // Depth 4 exceeds maxDepth=3
    expect(() =>
      ledger.spawnChildBudget('lead_1', 'worker_too_deep', 4, { maxTokens: 1000, maxCostUsd: 0.1 })
    ).toThrow(BudgetLimitExceededError);

    // Reserve & settle
    const res = ledger.reserve('lead_1', 3000, 0.3);
    expect(ledger.getSnapshot('root').reservedTokens).toBe(3000);

    // Reservation exceeding remaining child budget fails
    expect(() => ledger.reserve('lead_1', 4000, 0.4)).toThrow(BudgetLimitExceededError);

    ledger.settle(res.reservationId, 2200, 0.22);
    expect(ledger.getSnapshot('root').settledTokens).toBe(2200);
    expect(ledger.getSnapshot('root').reservedTokens).toBe(0);
  });
});

describe('@conclave/core — Secret Scanner & Hash-Chained Audit Log (ADR-0008)', () => {
  it('redacts secrets and detects hash-chain tampering', () => {
    const scanner = new SecretScanner(['CUSTOM_CANARY_KEY_999888']);
    const log = new HashChainedAuditLog(scanner);

    log.append('run_1', 'worker_1', 'adapter.stdout', {
      line: 'Using key sk-ant-api03-1234567890abcdefghij and CUSTOM_CANARY_KEY_999888',
      apiKey: 'raw-secret-value'
    });
    log.append('run_1', 'gate_runner', 'gate.passed', { gate: 'typecheck' });

    const events = log.getEvents('run_1');
    expect(events[0]!.payload.line).toBe(
      'Using key [REDACTED_SECRET] and [REDACTED_SECRET]'
    );
    expect(events[0]!.payload.apiKey).toBe('[REDACTED_SECRET]');
    expect(log.verifyIntegrity().valid).toBe(true);

    // Simulate tampering
    events[0]!.payload.line = 'tampered';
    const checkAfterTamper = log.verifyIntegrity();
    expect(checkAfterTamper.valid).toBe(false);
    expect(checkAfterTamper.brokenAtSeq).toBe(1);
  });
});

describe('@conclave/core — Pre-Run Provider Disclosure & Exclusion', () => {
  it('blocks excluded providers and surfaces contributor tier warnings', () => {
    const tasks: TaskNode[] = [
      {
        id: 't1',
        title: 'Task 1',
        prompt: 'Do work',
        type: 'core_logic',
        depth: 1,
        writeGlobs: ['src/a.ts'],
        readOnlyGlobs: ['contract/**'],
        deps: []
      }
    ];
    const assignments = new Map([
      [
        't1',
        {
          adapterKey: 'muse_api',
          modelFamily: 'meta' as const,
          dataPolicyTier: 'contributor_or_unpaid' as const,
          egressHosts: ['api.meta.ai']
        }
      ]
    ]);

    const manifest = buildPreRunDisclosureManifest('run_1', tasks, assignments, []);
    expect(manifest.requiresWarningAck).toBe(true);
    expect(manifest.items[0]!.warnings[0]).toMatch(/Contributor\/Unpaid tier/);

    expect(() =>
      buildPreRunDisclosureManifest('run_1', tasks, assignments, ['muse_api'])
    ).toThrow(ProviderExcludedError);
  });
});
