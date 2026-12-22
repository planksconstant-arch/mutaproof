/**
 * MutaProof v19.0 — Hardened Stage-1 Execution Sandbox Runner (`sandbox-runner.ts`).
 *
 * Closes Red-Team host-escape vectors (`rt-5-host-fs-escape` and `rt-6-pr-outbound-socket`)
 * with two zero-dependency isolation tiers:
 *
 *   1. `--sandbox-node-perm` (Zero-Docker Built-in Node 24 Permission Model):
 *      - Enforces V8/Node `--permission` filesystem confinement (`--allow-fs-read=<mirror>`,
 *        `--allow-fs-write=<mirror>`), blocking arbitrary host FS reads/writes with `ERR_ACCESS_DENIED`.
 *      - Injects a hardened `--require` network-egress guard that blocks `http`, `https`, `net`,
 *        `tls`, `dgram`, `dns`, and `globalThis.fetch` (`ERR_MUTAPROOF_NETWORK_BLOCKED`).
 *
 *   2. `--sandbox-docker [image]` (Kernel-Level Container Isolation for All Languages):
 *      - Wraps any test binary (Node, Python, Go, Rust, Ruby, Java) inside an ephemeral container:
 *        `docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges:true
 *         --pids-limit=256 --memory=1g --tmpfs /tmp:rw,noexec,nosuid,size=256m -v <mirror>:/workspace:rw`
 */

import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type SandboxMode = 'none' | 'node-perm' | 'docker';

export interface SandboxConfig {
  mode: SandboxMode;
  dockerImage: string;
  blockNetwork: boolean;
}

const AIRGAP_PRELOAD_FILENAME = 'mutaproof-airgap-guard-v1.cjs';

const AIRGAP_PRELOAD_SOURCE = `'use strict';
// MutaProof v19.0 Air-Gap Network Guard (loaded via --require inside --sandbox-node-perm)
function denyNet(op) {
  const err = new Error('MUTAPROOF_SANDBOX_NETWORK_BLOCKED: outbound network call (' + op + ') denied in sandbox mode');
  err.code = 'ERR_MUTAPROOF_NETWORK_BLOCKED';
  throw err;
}
for (const modName of ['net', 'tls', 'http', 'https', 'dgram', 'dns']) {
  try {
    const mod = require(modName);
    if (modName === 'net' && mod.Socket && mod.Socket.prototype) {
      Object.defineProperty(mod.Socket.prototype, 'connect', {
        value: function blockedConnect() { denyNet('net.Socket.connect'); },
        writable: false,
        configurable: false
      });
    }
    for (const fn of ['connect', 'createConnection', 'request', 'get', 'createSocket', 'lookup', 'resolve', 'resolve4', 'resolve6']) {
      if (typeof mod[fn] === 'function') {
        try {
          Object.defineProperty(mod, fn, {
            value: function blockedNetFn() { denyNet(modName + '.' + fn); },
            writable: false,
            configurable: false
          });
        } catch {
          // ignore non-configurable built-in property
        }
      }
    }
  } catch {
    // module unavailable
  }
}
if (typeof globalThis.fetch === 'function') {
  try {
    Object.defineProperty(globalThis, 'fetch', {
      value: function blockedFetch() { return Promise.reject(new Error('MUTAPROOF_SANDBOX_NETWORK_BLOCKED: fetch denied')); },
      writable: false,
      configurable: false
    });
  } catch {
    // ignore
  }
}
`;

export function resolveActiveSandboxConfig(): SandboxConfig {
  const rawMode = (process.env.MUTAPROOF_SANDBOX_MODE ?? '').trim().toLowerCase();
  const mode: SandboxMode = rawMode === 'docker' ? 'docker' : rawMode === 'node-perm' ? 'node-perm' : 'none';
  const dockerImage = (process.env.MUTAPROOF_SANDBOX_IMAGE ?? '').trim() || 'node:22-bookworm-slim';
  const blockNetwork = process.env.MUTAPROOF_SANDBOX_AIRGAP !== '0';
  return { mode, dockerImage, blockNetwork };
}

export function ensureAirgapPreloadFile(): string {
  const preloadPath = path.join(os.tmpdir(), AIRGAP_PRELOAD_FILENAME);
  try {
    if (!fsSync.existsSync(preloadPath) || fsSync.readFileSync(preloadPath, 'utf8') !== AIRGAP_PRELOAD_SOURCE) {
      fsSync.writeFileSync(preloadPath, AIRGAP_PRELOAD_SOURCE, 'utf8');
    }
  } catch {
    // best-effort fallback
  }
  return preloadPath;
}

export function isNodeBinary(binary: string): boolean {
  const base = path.basename(binary).toLowerCase();
  return base === 'node' || base === 'node.exe';
}

export function buildDockerSandboxCommand(input: {
  cwd: string;
  binary: string;
  args: string[];
  dockerImage?: string;
}): { binary: string; args: string[] } {
  const absCwd = path.resolve(input.cwd);
  const image = input.dockerImage?.trim() || 'node:22-bookworm-slim';
  // Inside the Linux container, translate host node.exe paths to `node`
  const containerBin = isNodeBinary(input.binary) ? 'node' : input.binary;
  return {
    binary: 'docker',
    args: [
      'run',
      '--rm',
      '--network=none',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--pids-limit=256',
      '--memory=1g',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,size=256m',
      '-v',
      `${absCwd}:/workspace:rw`,
      '-w',
      '/workspace',
      image,
      containerBin,
      ...input.args
    ]
  };
}

export function buildNodePermSandboxCommand(input: {
  cwd: string;
  binary: string;
  args: string[];
  blockNetwork?: boolean;
}): { binary: string; args: string[] } {
  const absCwd = path.resolve(input.cwd);
  let realCwd = absCwd;
  try {
    realCwd = fsSync.realpathSync(absCwd);
  } catch {
    // ignore
  }

  const readPaths = new Set<string>([absCwd, realCwd]);
  const writePaths = new Set<string>([absCwd, realCwd]);

  // Allow reading symlinked node_modules target (read-only) if present in sparse shadow mirror
  const nmPath = path.join(realCwd, 'node_modules');
  if (fsSync.existsSync(nmPath)) {
    try {
      readPaths.add(fsSync.realpathSync(nmPath));
    } catch {
      // ignore
    }
  }

  const preloadArgs: string[] = [];
  if (input.blockNetwork !== false) {
    const preloadPath = ensureAirgapPreloadFile();
    readPaths.add(preloadPath);
    try {
      readPaths.add(fsSync.realpathSync(preloadPath));
    } catch {
      // ignore
    }
    preloadArgs.push('--require', preloadPath);
  }

  const adjustedArgs = [...input.args];
  if (adjustedArgs.includes('--test') && !adjustedArgs.some((a) => a.startsWith('--test-isolation'))) {
    const testIdx = adjustedArgs.indexOf('--test');
    adjustedArgs.splice(testIdx + 1, 0, '--test-isolation=none');
  }

  const permFlags: string[] = [
    '--permission',
    ...[...readPaths].map((p) => `--allow-fs-read=${p}`),
    ...[...writePaths].map((p) => `--allow-fs-write=${p}`),
    ...preloadArgs
  ];

  return {
    binary: input.binary,
    args: [...permFlags, ...adjustedArgs]
  };
}

export function wrapCommandWithSandbox(
  cwd: string,
  binary: string,
  args: string[],
  override?: Partial<SandboxConfig>
): { binary: string; args: string[]; sandboxApplied: SandboxMode } {
  const base = resolveActiveSandboxConfig();
  const cfg: SandboxConfig = {
    mode: override?.mode ?? base.mode,
    dockerImage: override?.dockerImage ?? base.dockerImage,
    blockNetwork: override?.blockNetwork ?? base.blockNetwork
  };

  if (cfg.mode === 'docker') {
    const wrapped = buildDockerSandboxCommand({ cwd, binary, args, dockerImage: cfg.dockerImage });
    return { ...wrapped, sandboxApplied: 'docker' };
  }
  if (cfg.mode === 'node-perm' && isNodeBinary(binary)) {
    const wrapped = buildNodePermSandboxCommand({ cwd, binary, args, blockNetwork: cfg.blockNetwork });
    return { ...wrapped, sandboxApplied: 'node-perm' };
  }
  return { binary, args, sandboxApplied: 'none' };
}
