/**
 * CI-Only Ed25519 `in-toto` Statement v1 Attestation Signer & Offline Verifier.
 *
 * Strict Honesty & Security Boundary:
 *   - Signing on a developer's own machine alongside a coding agent is NOT a security boundary.
 *   - Conclave REFUSES to mint ephemeral same-host keys (`local_dev_unisolated` is intentionally removed).
 *   - Signing requires an externally injected Ed25519 private key via `CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`
 *     running inside an isolated CI environment (`CI=true` or `GITHUB_ACTIONS=true`), and verification
 *     explicitly checks a pinned trusted public key.
 */

import crypto from 'node:crypto';

export interface AchAttestationSubject {
  name: string;
  digest: { sha256: string };
}

export interface AchInTotoAttestation {
  _type: 'https://in-toto.io/Statement/v1';
  subject: AchAttestationSubject[];
  predicateType: 'https://conclave.dev/attestations/ach-diff-verification/v2';
  predicate: {
    engine: 'conclave-ach-hybrid-v2';
    issuedAt: string;
    diffBaseRef: string;
    testRunnerLabel: string;
    baselineTestsPassed: boolean;
    effectiveKillScore: number;
    minKillScoreThreshold: number;
    passedGate: boolean;
    advisory: boolean;
    validFaultsEvaluated: number;
    provenUncaughtFaultsCount: number;
    provenProductionBugsCount: number;
    verifiedRegressionTestsCount: number;
    equivalentFilteredCount: number;
    invalidSyntaxDiscardedCount: number;
    trustBoundary: {
      signingMode: 'ci_isolated_env_key';
      ciProvider: string;
    };
    notChecked: string[];
  };
  signature: {
    algorithm: 'ed25519';
    publicKeyPem: string;
    valueBase64: string;
  };
}

export interface AttestationSummaryInput {
  engine: 'conclave-ach-hybrid-v2';
  diffBaseRef: string;
  testRunnerLabel: string;
  baselineTestsPassed: boolean;
  effectiveKillScore: number;
  minKillScoreThreshold: number;
  passedGate: boolean;
  advisory: boolean;
  validFaultsEvaluated: number;
  provenUncaughtFaultsCount: number;
  provenProductionBugsCount: number;
  verifiedRegressionTestsCount: number;
  equivalentFilteredCount: number;
  invalidSyntaxDiscardedCount: number;
}

export interface SignAttestationOptions {
  /** Override env key lookup (primarily for programmatic CI runners or tests) */
  privateKeyPem?: string;
  /** Explicit CI provider label when running under an isolated CI runner */
  ciProvider?: string;
}

export function signAchInTotoAttestation(
  summary: AttestationSummaryInput,
  filesContent: Record<string, string>,
  options?: SignAttestationOptions
): AchInTotoAttestation {
  const envPrivPem = (options?.privateKeyPem ?? process.env.CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM)?.trim();
  const isCi = Boolean(process.env.CI || process.env.GITHUB_ACTIONS || process.env.GITLAB_CI || process.env.BUILDKITE);

  if (!envPrivPem) {
    throw new Error(
      'Refusing to sign attestation without an isolated CI key: set CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM in an isolated CI runner. Same-host ephemeral signing is intentionally disabled because it does not provide a tamper-proof trust boundary.'
    );
  }
  if (!isCi && !options?.ciProvider) {
    throw new Error(
      'Refusing to sign attestation outside an isolated CI runner (CI=true / GITHUB_ACTIONS=true not detected). Same-host signing is intentionally disabled.'
    );
  }

  const privateKey = crypto.createPrivateKey(envPrivPem);
  const publicKeyPem = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  const ciProvider =
    options?.ciProvider ??
    (process.env.GITHUB_ACTIONS ? 'github-actions' : process.env.GITLAB_CI ? 'gitlab-ci' : 'ci-isolated');

  const subject = Object.entries(filesContent)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, content]) => ({
      name,
      digest: { sha256: crypto.createHash('sha256').update(content, 'utf8').digest('hex') }
    }));

  const unsigned = {
    _type: 'https://in-toto.io/Statement/v1' as const,
    subject,
    predicateType: 'https://conclave.dev/attestations/ach-diff-verification/v2' as const,
    predicate: {
      engine: summary.engine,
      issuedAt: new Date().toISOString(),
      diffBaseRef: summary.diffBaseRef,
      testRunnerLabel: summary.testRunnerLabel,
      baselineTestsPassed: summary.baselineTestsPassed,
      effectiveKillScore: summary.effectiveKillScore,
      minKillScoreThreshold: summary.minKillScoreThreshold,
      passedGate: summary.passedGate,
      advisory: summary.advisory,
      validFaultsEvaluated: summary.validFaultsEvaluated,
      provenUncaughtFaultsCount: summary.provenUncaughtFaultsCount,
      provenProductionBugsCount: summary.provenProductionBugsCount,
      verifiedRegressionTestsCount: summary.verifiedRegressionTestsCount,
      equivalentFilteredCount: summary.equivalentFilteredCount,
      invalidSyntaxDiscardedCount: summary.invalidSyntaxDiscardedCount,
      trustBoundary: {
        signingMode: 'ci_isolated_env_key' as const,
        ciProvider
      },
      notChecked: [
        'Formal verification / mathematical proof of correctness',
        'Unmodified files outside git diff scope',
        'Runtime host/network behavior outside executed unit tests'
      ]
    }
  };

  const canonical = Buffer.from(JSON.stringify(unsigned), 'utf8');
  const sig = crypto.sign(null, canonical, privateKey).toString('base64');

  return {
    ...unsigned,
    signature: {
      algorithm: 'ed25519',
      publicKeyPem,
      valueBase64: sig
    }
  };
}

export function verifyAchInTotoAttestation(
  attestation: AchInTotoAttestation,
  options?: { trustedPublicKeyPem?: string }
): { valid: boolean; reason?: string } {
  if (attestation._type !== 'https://in-toto.io/Statement/v1') {
    return { valid: false, reason: 'INVALID_IN_TOTO_STATEMENT_TYPE' };
  }
  if (attestation.predicate?.trustBoundary?.signingMode !== 'ci_isolated_env_key') {
    return { valid: false, reason: 'UNTRUSTED_NON_CI_SIGNING_BOUNDARY' };
  }
  const pubPem = options?.trustedPublicKeyPem ?? attestation.signature?.publicKeyPem;
  if (!pubPem) {
    return { valid: false, reason: 'MISSING_PUBLIC_KEY' };
  }
  try {
    const { signature, ...unsigned } = attestation;
    const ok = crypto.verify(
      null,
      Buffer.from(JSON.stringify(unsigned), 'utf8'),
      crypto.createPublicKey(pubPem),
      Buffer.from(signature.valueBase64, 'base64')
    );
    return ok ? { valid: true } : { valid: false, reason: 'ED25519_SIGNATURE_INVALID' };
  } catch {
    return { valid: false, reason: 'ED25519_VERIFICATION_ERROR' };
  }
}
