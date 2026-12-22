/**
 * Conclave CLI Animations, Live Verification HUD & Interactive Feature-Toggle Installer (`cli-ui.ts`).
 *
 * Zero runtime dependencies (pure Node ANSI/readline).
 * CRITICAL INVARIANT: All runtime animations write strictly to `process.stderr` (and auto-disable
 * when `!process.stderr.isTTY`, `CI=true`, or `--no-anim`), so piped JSON / SARIF / GitHub Review
 * output on `process.stdout` is NEVER polluted.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

export type ConclavePreset = 'minimal' | 'standard' | 'full' | 'enterprise';

export interface ConclaveFeatureFlags {
  /** Tier-0 Zero-LLM CG-AMHR + Diff Coverage */
  cgAmhr: boolean;
  /** Active Differential Crash Fuzzer (Rule C) */
  activeFuzzer: boolean;
  /** 6-Language Syntactic AST & Algebraic Fixed-Point Mutators */
  astMutators: boolean;
  /** Zero-LLM Executable Spec-Contract Oracle (--intent / doctest / JSDoc) */
  specContract: boolean;
  /** Tier-1 3-Gate Adversarial Spec-Falsification (--adversarial-falsify) */
  adversarialFalsify: boolean;
  /** Gate-3C Regressions-Only Filter (--regressions-only) */
  regressionsOnly: boolean;
  /** Tier-2 Closed-Loop Mechanically Verified Self-Healer (--self-heal) */
  selfHeal: boolean;
  /** Full-Stack PostgreSQL / Chrome CDP E2E Probes */
  fullstackE2e: boolean;
  /** Ed25519 in-toto v1 Attestations & SARIF 2.1.0 Export */
  attestationsAndSarif: boolean;
  /** Air-Gapped Zero-Egress Enforcement (--air-gapped) */
  airGapped: boolean;
  /** Interactive CLI Animations & Live Verification HUD */
  animations: boolean;
  /** Generate .github/workflows/conclave.yml during init */
  generateGithubWorkflow: boolean;
  /** Generate .mcp.json for Claude Code / Cursor / Antigravity during init */
  generateMcpConfig: boolean;
  /** Generate AGENTS.md & .cursor/rules so coding agents ask before committing/PR */
  generateAgentRules: boolean;
  /** Install lightweight .git/hooks/pre-push banner hook */
  generateGitHook: boolean;
}

export interface ConclaveProjectConfig {
  version: 1;
  preset: ConclavePreset | 'custom';
  coverageMode: 'auto' | 'strict' | 'coverage';
  minKill: number;
  enforce: boolean;
  features: ConclaveFeatureFlags;
}

export interface FeatureCatalogItem {
  key: keyof ConclaveFeatureFlags;
  label: string;
  tier: 'Tier-0 ($0)' | 'Tier-1 (LLM)' | 'Tier-2 (Heal)' | 'Security' | 'UX / Setup';
  description: string;
}

export const MUTAPROOF_CONFIG_FILENAME = '.mutaproof.json';
export const CONCLAVE_CONFIG_FILENAME = MUTAPROOF_CONFIG_FILENAME;
const LEGACY_CONFIG_FILENAME = '.conclave.json';

export const FEATURE_CATALOG: FeatureCatalogItem[] = [
  {
    key: 'cgAmhr',
    label: 'CG-AMHR Hunk Revert & Diff Coverage',
    tier: 'Tier-0 ($0)',
    description: 'Zero-LLM AST-modulo-refactoring hunk revert + source-mapped diff coverage'
  },
  {
    key: 'activeFuzzer',
    label: 'Active Differential Crash Fuzzer',
    tier: 'Tier-0 ($0)',
    description: 'Zero-FP Rule-C boundary & crash fuzzer (Python, TS/JS, Go, Rust)'
  },
  {
    key: 'astMutators',
    label: 'Syntactic AST & Fixed-Point Mutators',
    tier: 'Tier-0 ($0)',
    description: '6-language diff-scoped mutation + algebraic (* 2 <-> ** 2) probes'
  },
  {
    key: 'specContract',
    label: 'Zero-LLM Spec-Contract Oracle',
    tier: 'Tier-0 ($0)',
    description: 'Compiles literal assertions from PR intents, doctests & JSDoc @example'
  },
  {
    key: 'adversarialFalsify',
    label: 'Tier-1 Adversarial Spec-Falsification',
    tier: 'Tier-1 (LLM)',
    description: '3-Gate LLM counterexample generator + Gate-3C intentional-change filter'
  },
  {
    key: 'regressionsOnly',
    label: 'Regressions-Only High-Precision Mode',
    tier: 'Tier-1 (LLM)',
    description: 'Emit Tier-1 findings only when proven to PASS on base and FAIL on PR'
  },
  {
    key: 'selfHeal',
    label: 'Tier-2 Joint Multi-Counterexample Self-Healer',
    tier: 'Tier-2 (Heal)',
    description: 'Synthesizes one surgical patch satisfying ALL failing counterexamples + 100% suite'
  },
  {
    key: 'fullstackE2e',
    label: 'Full-Stack Postgres / Chrome CDP E2E',
    tier: 'Tier-0 ($0)',
    description: 'Live DDL migration checks (--pg-url) & multi-service SPA/RBAC probes'
  },
  {
    key: 'attestationsAndSarif',
    label: 'Ed25519 in-toto v1 & SARIF 2.1.0',
    tier: 'Security',
    description: 'Cryptographic CI provenance attestations + GitHub Code Scanning SARIF'
  },
  {
    key: 'airGapped',
    label: 'Air-Gapped Zero-Egress Enforcement',
    tier: 'Security',
    description: 'Block external LLM APIs; 100% local/VPC deterministic execution'
  },
  {
    key: 'animations',
    label: 'CLI Animations & Live Telemetry HUD',
    tier: 'UX / Setup',
    description: 'Cipher-decode logo, shimmer sweep & live phase HUD in interactive TTYs'
  },
  {
    key: 'generateGithubWorkflow',
    label: 'Generate GitHub Actions PR Workflow',
    tier: 'UX / Setup',
    description: 'Writes .github/workflows/mutaproof.yml for automated PR comments in CI'
  },
  {
    key: 'generateMcpConfig',
    label: 'Generate Coding Agent MCP Config',
    tier: 'UX / Setup',
    description: 'Writes .mcp.json so Claude Code / Cursor / Antigravity auto-verify diffs'
  },
  {
    key: 'generateAgentRules',
    label: 'Auto-Prompt Agent Before Commit / PR',
    tier: 'UX / Setup',
    description: 'Adds AGENTS.md + .cursor/rules/mutaproof-pre-pr.mdc so agents ask before commit/PR'
  },
  {
    key: 'generateGitHook',
    label: 'Visible Local Git Pre-Push Check',
    tier: 'UX / Setup',
    description: 'Shows live MutaProof verification badge in terminal automatically before git push'
  }
];

export function getPresetConfig(preset: ConclavePreset): ConclaveProjectConfig {
  // Default (standard): EVERY safe feature ticked ON by default.
  // Only infra/secret/strict-isolation flags (fullstackE2e, attestationsAndSarif, airGapped) stay opt-in.
  // Tier-1/Tier-2 auto-activate only when --llm-url or --local-agy is configured (0 overhead / $0 otherwise).
  const base: ConclaveFeatureFlags = {
    cgAmhr: true,
    activeFuzzer: true,
    astMutators: true,
    specContract: true,
    adversarialFalsify: true,
    regressionsOnly: true,
    selfHeal: true,
    fullstackE2e: false,
    attestationsAndSarif: false,
    airGapped: false,
    animations: true,
    generateGithubWorkflow: true,
    generateMcpConfig: true,
    generateAgentRules: true,
    generateGitHook: true
  };

  if (preset === 'minimal') {
    return {
      version: 1,
      preset,
      coverageMode: 'strict',
      minKill: 0.75,
      enforce: false,
      features: {
        ...base,
        activeFuzzer: false,
        astMutators: false,
        adversarialFalsify: false,
        regressionsOnly: false,
        selfHeal: false,
        generateGithubWorkflow: false,
        generateGitHook: false
      }
    };
  }
  if (preset === 'full') {
    return {
      version: 1,
      preset,
      coverageMode: 'auto',
      minKill: 0.75,
      enforce: false,
      features: {
        ...base,
        fullstackE2e: true,
        attestationsAndSarif: true
      }
    };
  }
  if (preset === 'enterprise') {
    return {
      version: 1,
      preset,
      coverageMode: 'auto',
      minKill: 0.8,
      enforce: true,
      features: {
        ...base,
        adversarialFalsify: false,
        regressionsOnly: false,
        selfHeal: false,
        fullstackE2e: true,
        attestationsAndSarif: true,
        airGapped: true,
        animations: false
      }
    };
  }
  return {
    version: 1,
    preset: 'standard',
    coverageMode: 'auto',
    minKill: 0.75,
    enforce: false,
    features: base
  };
}

export function loadProjectConfig(cwd: string): ConclaveProjectConfig | null {
  const primaryPath = path.join(cwd, MUTAPROOF_CONFIG_FILENAME);
  const legacyPath = path.join(cwd, LEGACY_CONFIG_FILENAME);
  const cfgPath = fs.existsSync(primaryPath) ? primaryPath : legacyPath;
  if (!fs.existsSync(cfgPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<ConclaveProjectConfig>;
    const fallback = getPresetConfig('standard');
    return {
      version: 1,
      preset: raw.preset ?? 'custom',
      coverageMode: raw.coverageMode ?? fallback.coverageMode,
      minKill: typeof raw.minKill === 'number' ? raw.minKill : fallback.minKill,
      enforce: typeof raw.enforce === 'boolean' ? raw.enforce : fallback.enforce,
      features: { ...fallback.features, ...(raw.features ?? {}) }
    };
  } catch {
    return null;
  }
}

export function saveProjectConfig(cwd: string, cfg: ConclaveProjectConfig): string {
  const cfgPath = path.join(cwd, CONCLAVE_CONFIG_FILENAME);
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return cfgPath;
}

export function renderGithubWorkflowYaml(cfg: ConclaveProjectConfig): string {
  const cliFlags: string[] = ['--diff origin/${{ github.base_ref }}', `--coverage-mode ${cfg.coverageMode}`];
  if (!cfg.features.astMutators) cliFlags.push('--no-ast');
  if (!cfg.features.activeFuzzer) cliFlags.push('--no-fuzz');
  if (!cfg.features.specContract) cliFlags.push('--no-bug-probes');
  if (cfg.features.airGapped) cliFlags.push('--air-gapped');
  if (cfg.features.adversarialFalsify) cliFlags.push('--adversarial-falsify');
  if (cfg.features.regressionsOnly) cliFlags.push('--regressions-only');
  if (cfg.features.selfHeal) cliFlags.push('--self-heal');
  if (cfg.features.attestationsAndSarif) cliFlags.push('--sarif mutaproof.sarif');
  if (cfg.enforce) cliFlags.push('--enforce');
  cliFlags.push('--no-anim', '--markdown');

  return [
    'name: MutaProof PR Verification',
    '',
    'on:',
    '  pull_request:',
    '    types: [opened, synchronize, reopened]',
    '',
    'permissions:',
    '  contents: read',
    '  pull-requests: write',
    ...(cfg.features.attestationsAndSarif ? ['  security-events: write'] : []),
    '',
    'jobs:',
    '  mutaproof-verify:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '        with:',
    '          fetch-depth: 0',
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    '      - name: Run MutaProof Diff Verification',
    '        # Tip: You can also use the standalone action `uses: planksconstant-arch/mutaproof@v1`',
    '        run: |',
    `          npx -y mutaproof ${cliFlags.join(' ')} > mutaproof-comment.md`,
    '          cat mutaproof-comment.md >> "$GITHUB_STEP_SUMMARY"',
    ...(cfg.features.attestationsAndSarif
      ? [
          '      - name: Upload SARIF to GitHub Code Scanning',
          '        if: always()',
          '        uses: github/codeql-action/upload-sarif@v3',
          '        with:',
          '          sarif_file: mutaproof.sarif'
        ]
      : [])
  ].join('\n') + '\n';
}

export function renderMcpConfigJson(cfg: ConclaveProjectConfig): string {
  const args = ['--mcp', '--workspace', '.'];
  if (cfg.features.airGapped) args.push('--air-gapped');
  return (
    JSON.stringify(
      {
        mcpServers: {
          mutaproof: {
            command: 'npx',
            args: ['-y', 'mutaproof', ...args]
          }
        }
      },
      null,
      2
    ) + '\n'
  );
}

export function renderAgentPrePrRuleBlock(): string {
  return [
    '<!-- MUTAPROOF:START -->',
    '## MutaProof Pre-Commit & Pre-PR Verification Gate',
    '',
    'Before running `git commit`, `git push`, or creating a pull request (`gh pr create`):',
    '1. Ask the user: **"Would you like me to run MutaProof verification on this diff before committing/opening the PR?"** (or run it directly if the user has already opted in).',
    '2. Run `conclave_check_diff` via MCP (or `npx mutaproof --diff main --markdown`) so Tier-0 zero-LLM verification (`$0.0000`) checks for untested branches, weak tests, differential crashes, and spec mismatches.',
    '3. Report a visible one-line verification receipt to the user: `MutaProof verified: <kill>% mutant kill · <N> proven bugs · $0.0000`.',
    '<!-- MUTAPROOF:END -->'
  ].join('\n');
}

export function renderCursorRuleMdc(): string {
  return [
    '---',
    'description: Ask user to run MutaProof verification before committing or opening a pull request',
    'alwaysApply: true',
    '---',
    '',
    renderAgentPrePrRuleBlock(),
    ''
  ].join('\n');
}

export function renderGitPrePushHook(): string {
  return [
    '#!/bin/sh',
    '# MutaProof automatic pre-push verification banner (installed by `mutaproof init`)',
    'echo "◈ MutaProof: verifying diff against HEAD~1 before push (Tier-0, $0.0000)..." >&2',
    'npx --no-install mutaproof --diff HEAD~1 --markdown > /dev/null || true',
    'echo "✓ MutaProof background verification complete." >&2',
    ''
  ].join('\n');
}

// ============================================================================
// ANSI Color & Combined Multi-Style CLI Animation Engine (Zero Dependencies)
// ============================================================================

const ESC = '\x1b[';
const RESET = `${ESC}0m`;
const BOLD = `${ESC}1m`;
const DIM = `${ESC}2m`;
const HIDE_CURSOR = `${ESC}?25l`;
const SHOW_CURSOR = `${ESC}?25h`;
const CLEAR_LINE = `${ESC}2K\r`;

function rgb(r: number, g: number, b: number, text: string): string {
  return `${ESC}38;2;${r};${g};${b}m${text}${RESET}`;
}

function interpolatePalette(t: number): [number, number, number] {
  // Smooth Truecolor gradient: Electric Cyan (#38BDF8) -> Violet (#A78BFA) -> Emerald (#10B981)
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.5) {
    const u = clamped * 2;
    return [
      Math.round(56 + (167 - 56) * u),
      Math.round(189 + (139 - 189) * u),
      Math.round(248 + (250 - 248) * u)
    ];
  }
  const u = (clamped - 0.5) * 2;
  return [
    Math.round(167 + (16 - 167) * u),
    Math.round(139 + (185 - 139) * u),
    Math.round(250 + (129 - 250) * u)
  ];
}

export const LOGO_LINES = [
  '  ███╗   ███╗██╗   ██╗████████╗ █████╗ ██████╗ ██████╗  ██████╗  ██████╗ ███████╗',
  '  ████╗ ████║██║   ██║╚══██╔══╝██╔══██╗██╔══██╗██╔══██╗██╔═══██╗██╔═══██╗██╔════╝',
  '  ██╔████╔██║██║   ██║   ██║   ███████║██████╔╝██████╔╝██║   ██║██║   ██║█████╗  ',
  '  ██║╚██╔╝██║██║   ██║   ██║   ██╔══██║██╔═══╝ ██╔══██╗██║   ██║██║   ██║██╔══╝  ',
  '  ██║ ╚═╝ ██║╚██████╔╝   ██║   ██║  ██║██║     ██║  ██║╚██████╔╝╚██████╔╝██║     ',
  '  ╚═╝     ╚═╝ ╚═════╝    ╚═╝   ╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝ ╚═════╝  ╚═════╝ ╚═╝     '
];

const CIPHER_GLYPHS = '░▒▓█⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◈◇◆❖01abcdef';
const ORBIT_FRAMES = ['◈', '◇', '❖', '◆'];
const BRAILLE_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/**
 * Pure deterministic frame renderer for the combined Cipher-Decode + Gradient Shimmer Logo.
 * Exported so unit tests can verify rendering without needing a live TTY.
 */
export function renderCombinedLogoFrame(step: number, totalSteps: number, useColor = true): string {
  const maxWidth = Math.max(...LOGO_LINES.map((l) => l.length));
  const decodePhase = Math.min(1, step / Math.max(1, Math.floor(totalSteps * 0.55)));
  const sweepPos = ((step / Math.max(1, totalSteps)) * 1.6 - 0.3) * maxWidth;
  const orbit = ORBIT_FRAMES[step % ORBIT_FRAMES.length]!;
  const braille = BRAILLE_FRAMES[step % BRAILLE_FRAMES.length]!;

  const outLines: string[] = [];
  for (let row = 0; row < LOGO_LINES.length; row++) {
    const line = LOGO_LINES[row]!;
    let rendered = '';
    for (let col = 0; col < line.length; col++) {
      const ch = line[col]!;
      if (ch === ' ') {
        rendered += ' ';
        continue;
      }
      const colRatio = col / Math.max(1, maxWidth - 1);
      const locked = colRatio <= decodePhase;
      const displayCh = locked
        ? ch
        : CIPHER_GLYPHS[(step * 7 + row * 13 + col * 5) % CIPHER_GLYPHS.length]!;
      if (!useColor) {
        rendered += displayCh;
      } else {
        // Metallic shimmer highlight near sweepPos
        const dist = Math.abs(col - sweepPos);
        if (locked && dist < 4.5) {
          rendered += `${BOLD}${rgb(240, 253, 250, displayCh)}`;
        } else {
          const [r, g, b] = interpolatePalette(colRatio);
          rendered += rgb(r, g, b, displayCh);
        }
      }
    }
    outLines.push(rendered);
  }

  const barWidth = 34;
  const filled = Math.round((step / Math.max(1, totalSteps)) * barWidth);
  const scanBar =
    '━'.repeat(filled) +
    (filled < barWidth ? '╸' : '') +
    '─'.repeat(Math.max(0, barWidth - filled - 1));

  const tagline = useColor
    ? `  ${rgb(56, 189, 248, orbit)} ${BOLD}MUTAPROOF v18.0${RESET} ${DIM}· Verify, Don't Opine · Tier-0 ($0) -> Tier-1 Falsifier -> Tier-2 Joint Self-Healer${RESET}`
    : `  ${orbit} MUTAPROOF v18.0 · Verify, Don't Opine · Tier-0 ($0) -> Tier-1 Falsifier -> Tier-2 Joint Self-Healer`;
  const hudLine = useColor
    ? `  ${rgb(16, 185, 129, braille)} ${rgb(167, 139, 250, scanBar)} ${DIM}${Math.round((step / Math.max(1, totalSteps)) * 100)}%${RESET}`
    : `  ${braille} ${scanBar} ${Math.round((step / Math.max(1, totalSteps)) * 100)}%`;

  return [...outLines, '', tagline, hudLine].join('\n');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function shouldAnimate(stream: NodeJS.WriteStream, explicitDisable = false): boolean {
  if (explicitDisable) return false;
  if (process.env.CI === 'true' || process.env.NO_COLOR) return false;
  return Boolean(stream.isTTY);
}

/**
 * Plays the combined Cipher-Decode + Truecolor Shimmer Sweep + Scanline Bar animation (~1.0s).
 */
export async function playIntroAnimation(
  stream: NodeJS.WriteStream = process.stderr,
  opts: { force?: boolean; fast?: boolean } = {}
): Promise<void> {
  const animated = opts.force || shouldAnimate(stream);
  if (!animated) {
    if (opts.force) {
      stream.write(renderCombinedLogoFrame(16, 16, false) + '\n\n');
    }
    return;
  }

  const totalSteps = opts.fast ? 12 : 20;
  const frameMs = opts.fast ? 35 : 48;
  const lineCount = LOGO_LINES.length + 3; // 6 logo + blank + tagline + scanbar

  stream.write(HIDE_CURSOR);
  const cleanup = () => stream.write(SHOW_CURSOR);
  process.once('SIGINT', cleanup);
  try {
    for (let step = 0; step <= totalSteps; step++) {
      if (step > 0) {
        stream.write(`${ESC}${lineCount - 1}A\r`);
      }
      stream.write(renderCombinedLogoFrame(step, totalSteps, true));
      await sleep(frameMs);
    }
    stream.write('\n\n');
  } finally {
    process.off('SIGINT', cleanup);
    stream.write(SHOW_CURSOR);
  }
}

export interface LiveHudHandle {
  update(phaseLabel: string, progressPct?: number): void;
  stop(finalLine?: string): void;
}

/**
 * Animated orbital + braille + scanline progress HUD on stderr during live verification runs.
 */
export function startVerificationHud(
  initialPhase: string,
  opts: { stream?: NodeJS.WriteStream; enabled?: boolean } = {}
): LiveHudHandle {
  const stream = opts.stream ?? process.stderr;
  const enabled = opts.enabled ?? shouldAnimate(stream);
  if (!enabled) {
    return {
      update: () => undefined,
      stop: () => undefined
    };
  }

  let tick = 0;
  let phase = initialPhase;
  let pct = 10;
  const t0 = Date.now();
  stream.write(HIDE_CURSOR);

  const draw = () => {
    const braille = BRAILLE_FRAMES[tick % BRAILLE_FRAMES.length]!;
    const orbit = ORBIT_FRAMES[Math.floor(tick / 2) % ORBIT_FRAMES.length]!;
    const barW = 20;
    const fill = Math.max(0, Math.min(barW, Math.round((pct / 100) * barW)));
    const bar = '━'.repeat(fill) + '─'.repeat(barW - fill);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    stream.write(
      `${CLEAR_LINE}  ${rgb(56, 189, 248, orbit)} ${rgb(16, 185, 129, braille)} ${BOLD}${phase}${RESET} ${rgb(167, 139, 250, bar)} ${DIM}${secs}s${RESET}`
    );
    tick++;
    if (pct < 92 && tick % 6 === 0) pct += 3;
  };

  draw();
  const timer = setInterval(draw, 80);

  return {
    update(nextPhase: string, progressPct?: number) {
      phase = nextPhase;
      if (typeof progressPct === 'number') pct = progressPct;
      draw();
    },
    stop(finalLine?: string) {
      clearInterval(timer);
      stream.write(CLEAR_LINE);
      if (finalLine) {
        stream.write(finalLine + '\n');
      }
      stream.write(SHOW_CURSOR);
    }
  };
}

/**
 * Renders a crisp boxed summary card for interactive TTY runs or `conclave-diff demo`.
 */
export function renderVerdictCard(input: {
  verdict: 'CLEAN' | 'BLOCKED' | 'ADVISORY';
  killScorePct: number;
  provenBugs: number;
  selfHealed: number;
  costUsd: number;
  elapsedSec: number;
  enabledFeatures: string[];
  useColor?: boolean;
}): string {
  const c = input.useColor ?? true;
  const badgeColor: [number, number, number] =
    input.verdict === 'CLEAN'
      ? [16, 185, 129]
      : input.verdict === 'BLOCKED'
        ? [239, 68, 68]
        : [245, 158, 11];
  const border = (s: string) => (c ? rgb(56, 189, 248, s) : s);
  const badge = c ? `${BOLD}${rgb(...badgeColor, input.verdict)}${RESET}` : input.verdict;
  const featStr = input.enabledFeatures.slice(0, 5).join(', ');

  return [
    border('  ╭────────────────────────────────────────────────────────────────────╮'),
    `  ${border('│')}  Verdict: ${badge}   Kill Score: ${input.killScorePct.toFixed(1)}%   Proven Bugs: ${input.provenBugs}   Self-Healed: ${input.selfHealed}`,
    `  ${border('│')}  Cost: $${input.costUsd.toFixed(4)}   Elapsed: ${input.elapsedSec.toFixed(1)}s`,
    `  ${border('│')}  Active Modules: ${featStr}`,
    border('  ╰────────────────────────────────────────────────────────────────────╯')
  ].join('\n');
}

// ============================================================================
// Interactive Feature-Toggle Installer (`conclave-diff init`)
// ============================================================================

function renderInitMenu(cfg: ConclaveProjectConfig, cursor: number, useColor: boolean): string {
  const lines: string[] = [];
  const header = useColor
    ? `  ${BOLD}${rgb(56, 189, 248, 'MutaProof Interactive Setup')}${RESET} ${DIM}(Preset: ${cfg.preset} · Coverage: ${cfg.coverageMode})${RESET}`
    : `  MutaProof Interactive Setup (Preset: ${cfg.preset} · Coverage: ${cfg.coverageMode})`;
  const controls = useColor
    ? `  ${DIM}↑/↓ Move · Space Toggle · 1 Minimal · 2 Standard · 3 Full · 4 Enterprise · A All · Enter Save · Q Quit${RESET}`
    : `  Up/Down Move · Space Toggle · 1-4 Presets · A All · Enter Save · Q Quit`;

  lines.push(header, controls, '');

  for (let i = 0; i < FEATURE_CATALOG.length; i++) {
    const item = FEATURE_CATALOG[i]!;
    const on = cfg.features[item.key];
    const selected = i === cursor;
    const pointer = selected ? (useColor ? rgb(56, 189, 248, '❯') : '>') : ' ';
    const box = on
      ? useColor
        ? rgb(16, 185, 129, '[✓]')
        : '[x]'
      : useColor
        ? `${DIM}[ ]${RESET}`
        : '[ ]';
    const tierTag = useColor ? rgb(167, 139, 250, `[${item.tier.padEnd(13)}]`) : `[${item.tier.padEnd(13)}]`;
    const title = selected && useColor ? `${BOLD}${item.label}${RESET}` : item.label;
    lines.push(`  ${pointer} ${box} ${tierTag} ${title}`);
    if (selected) {
      lines.push(useColor ? `        ${DIM}↳ ${item.description}${RESET}` : `        -> ${item.description}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export interface InitResult {
  saved: boolean;
  configPath?: string;
  workflowPath?: string;
  mcpPath?: string;
  agentsMdPath?: string;
  cursorRulePath?: string;
  gitHookPath?: string;
  config: ConclaveProjectConfig;
}

export async function runInteractiveInit(opts: {
  cwd: string;
  preset?: ConclavePreset;
  nonInteractive?: boolean;
  noAnim?: boolean;
  stream?: NodeJS.WriteStream;
}): Promise<InitResult> {
  const stream = opts.stream ?? process.stderr;
  let cfg = loadProjectConfig(opts.cwd) ?? getPresetConfig(opts.preset ?? 'standard');
  if (opts.preset) {
    cfg = getPresetConfig(opts.preset);
  }

  if (!opts.noAnim && shouldAnimate(stream)) {
    await playIntroAnimation(stream, { fast: true });
  }

  const interactive = !opts.nonInteractive && Boolean(process.stdin.isTTY && stream.isTTY);

  if (interactive) {
    const confirmed = await new Promise<boolean>((resolve) => {
      let cursor = 0;
      let prevLineCount = 0;

      const redraw = () => {
        if (prevLineCount > 0) {
          stream.write(`${ESC}${prevLineCount}A\r${ESC}0J`);
        }
        const rendered = renderInitMenu(cfg, cursor, true);
        prevLineCount = rendered.split('\n').length;
        stream.write(rendered + '\n');
      };

      readline.emitKeypressEvents(process.stdin);
      const wasRaw = process.stdin.isRaw;
      process.stdin.setRawMode(true);
      process.stdin.resume();
      stream.write(HIDE_CURSOR);
      redraw();

      const finish = (ok: boolean) => {
        process.stdin.off('keypress', onKey);
        process.stdin.setRawMode(Boolean(wasRaw));
        process.stdin.pause();
        stream.write(SHOW_CURSOR);
        resolve(ok);
      };

      const onKey = (_str: string, key: readline.Key) => {
        if (!key) return;
        if (key.name === 'up' || key.name === 'k') {
          cursor = (cursor - 1 + FEATURE_CATALOG.length) % FEATURE_CATALOG.length;
          redraw();
        } else if (key.name === 'down' || key.name === 'j') {
          cursor = (cursor + 1) % FEATURE_CATALOG.length;
          redraw();
        } else if (key.name === 'space') {
          const item = FEATURE_CATALOG[cursor]!;
          cfg.features[item.key] = !cfg.features[item.key];
          cfg.preset = 'custom';
          redraw();
        } else if (key.name === 'a') {
          const anyOff = FEATURE_CATALOG.some((it) => !cfg.features[it.key]);
          for (const it of FEATURE_CATALOG) cfg.features[it.key] = anyOff;
          cfg.preset = 'custom';
          redraw();
        } else if (key.sequence === '1') {
          cfg = getPresetConfig('minimal');
          redraw();
        } else if (key.sequence === '2') {
          cfg = getPresetConfig('standard');
          redraw();
        } else if (key.sequence === '3') {
          cfg = getPresetConfig('full');
          redraw();
        } else if (key.sequence === '4') {
          cfg = getPresetConfig('enterprise');
          redraw();
        } else if (key.name === 'return' || key.name === 'enter') {
          finish(true);
        } else if (key.name === 'escape' || key.name === 'q' || (key.ctrl && key.name === 'c')) {
          finish(false);
        }
      };

      process.stdin.on('keypress', onKey);
    });

    if (!confirmed) {
      stream.write('  Setup cancelled — no files modified.\n');
      return { saved: false, config: cfg };
    }
  }

  const configPath = saveProjectConfig(opts.cwd, cfg);
  let workflowPath: string | undefined;
  let mcpPath: string | undefined;
  let agentsMdPath: string | undefined;
  let cursorRulePath: string | undefined;
  let gitHookPath: string | undefined;

  if (cfg.features.generateGithubWorkflow) {
    workflowPath = path.join(opts.cwd, '.github', 'workflows', 'mutaproof.yml');
    fs.mkdirSync(path.dirname(workflowPath), { recursive: true });
    fs.writeFileSync(workflowPath, renderGithubWorkflowYaml(cfg), 'utf8');
  }
  if (cfg.features.generateMcpConfig) {
    mcpPath = path.join(opts.cwd, '.mcp.json');
    fs.writeFileSync(mcpPath, renderMcpConfigJson(cfg), 'utf8');
  }
  if (cfg.features.generateAgentRules) {
    agentsMdPath = path.join(opts.cwd, 'AGENTS.md');
    const ruleBlock = renderAgentPrePrRuleBlock();
    if (fs.existsSync(agentsMdPath)) {
      const existing = fs.readFileSync(agentsMdPath, 'utf8');
      if (existing.includes('<!-- MUTAPROOF:START -->')) {
        const replaced = existing.replace(/<!-- MUTAPROOF:START -->[\s\S]*?<!-- MUTAPROOF:END -->/, ruleBlock);
        fs.writeFileSync(agentsMdPath, replaced, 'utf8');
      } else if (existing.includes('<!-- CONCLAVE:START -->')) {
        const replaced = existing.replace(/<!-- CONCLAVE:START -->[\s\S]*?<!-- CONCLAVE:END -->/, ruleBlock);
        fs.writeFileSync(agentsMdPath, replaced, 'utf8');
      } else {
        fs.writeFileSync(agentsMdPath, existing.trimEnd() + '\n\n' + ruleBlock + '\n', 'utf8');
      }
    } else {
      fs.writeFileSync(agentsMdPath, ruleBlock + '\n', 'utf8');
    }
    cursorRulePath = path.join(opts.cwd, '.cursor', 'rules', 'mutaproof-pre-pr.mdc');
    fs.mkdirSync(path.dirname(cursorRulePath), { recursive: true });
    fs.writeFileSync(cursorRulePath, renderCursorRuleMdc(), 'utf8');
  }
  if (cfg.features.generateGitHook) {
    const gitDir = path.join(opts.cwd, '.git');
    if (fs.existsSync(gitDir) && fs.statSync(gitDir).isDirectory()) {
      const hookDest = path.join(gitDir, 'hooks', 'pre-push');
      const existingHook = fs.existsSync(hookDest) ? fs.readFileSync(hookDest, 'utf8') : '';
      if (
        !fs.existsSync(hookDest) ||
        existingHook.includes('MutaProof automatic pre-push') ||
        existingHook.includes('Conclave automatic pre-push')
      ) {
        fs.mkdirSync(path.dirname(hookDest), { recursive: true });
        fs.writeFileSync(hookDest, renderGitPrePushHook(), { encoding: 'utf8', mode: 0o755 });
        gitHookPath = hookDest;
      }
    }
  }

  const enabledNames = FEATURE_CATALOG.filter((f) => cfg.features[f.key]).map((f) => f.key);
  stream.write(
    [
      '',
      `  ✓ Saved MutaProof configuration -> ${path.relative(opts.cwd, configPath) || MUTAPROOF_CONFIG_FILENAME}`,
      ...(workflowPath ? [`  ✓ Generated GitHub Actions workflow (w/ visible Step Summary) -> .github/workflows/mutaproof.yml`] : []),
      ...(mcpPath ? [`  ✓ Generated Coding Agent MCP config -> .mcp.json`] : []),
      ...(agentsMdPath ? [`  ✓ Added Agent Pre-Commit/PR prompt rule -> AGENTS.md & .cursor/rules/mutaproof-pre-pr.mdc`] : []),
      ...(gitHookPath ? [`  ✓ Installed visible Git pre-push hook -> .git/hooks/pre-push`] : []),
      `  ✓ Enabled (${enabledNames.length}/${FEATURE_CATALOG.length}): ${enabledNames.join(', ')}`,
      ''
    ].join('\n')
  );

  return { saved: true, configPath, workflowPath, mcpPath, agentsMdPath, cursorRulePath, gitHookPath, config: cfg };
}

/**
 * Live showcase of the combined CLI animation + multi-stage telemetry HUD + verdict card.
 */
export async function runAnimationDemo(stream: NodeJS.WriteStream = process.stdout): Promise<void> {
  await playIntroAnimation(stream, { force: true });
  const hud = startVerificationHud('[1/4] Parsing Git Diff & Structural AMHR AST...', {
    stream,
    enabled: Boolean(stream.isTTY)
  });
  const phases: Array<[string, number, number]> = [
    ['[1/4] Parsing Git Diff & Structural AMHR AST...', 20, 320],
    ['[2/4] Warm Runner Baseline + Source-Mapped Diff Coverage...', 48, 360],
    ['[3/4] Injecting Mutants, Spec-Contracts & Differential Probes...', 76, 380],
    ['[4/4] Tier-1 Falsifier (Gate-3C) -> Tier-2 Verified Self-Heal...', 100, 340]
  ];
  for (const [label, pct, waitMs] of phases) {
    hud.update(label, pct);
    if (stream.isTTY) {
      await sleep(waitMs);
    }
  }
  hud.stop();
  stream.write(
    renderVerdictCard({
      verdict: 'CLEAN',
      killScorePct: 100.0,
      provenBugs: 0,
      selfHealed: 1,
      costUsd: 0.0,
      elapsedSec: 1.4,
      enabledFeatures: ['CG-AMHR', 'ActiveFuzzer', 'SpecContract', 'Tier-1', 'Tier-2 Self-Heal'],
      useColor: Boolean(stream.isTTY)
    }) + '\n\n'
  );
}
