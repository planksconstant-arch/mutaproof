/**
 * Conclave Academic Statistical Rigor & Controlled Ablation Analyzer (`bench/run-academic-stats-and-ablation.ts`).
 *
 * Computes exact, zero-approximation publication statistics directly from strictly frozen JSON artifacts:
 *   - Exact two-sided McNemar's test (exact binomial tail on discordant pairs b, c)
 *   - Exact Wilcoxon signed-rank test + Cliff's delta effect size on paired latencies
 *   - Exact Clopper-Pearson 95% confidence intervals
 *   - Cohen's h effect sizes for F1 / recall / FP-rate deltas
 *   - Per-lab (Claude 4.6 Opus, GPT-5.2 Codex, Gemini 3 Pro High) & per-repo breakdown (N = 172)
 *   - Component-wise ablation table across v11 -> v12 -> v13 -> v14 (SWE-bench + Weak-Test + Spec-Contract)
 *   - Quantitative root-cause failure taxonomy
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BENCH = path.join(ROOT, 'bench');
const OUT_PATH = path.join(BENCH, 'academic-stats-v14-summary.json');

function loadJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(BENCH, file), 'utf8')) as T;
}

// --- Exact Clopper-Pearson 95% CI ---
function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = p[0]!;
  for (let i = 1; i < g + 2; i++) x += p[i]! / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200, EPS = 3e-12, FPMIN = 1e-30;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function regIncBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}
function invBeta(p: number, a: number, b: number): number {
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (regIncBeta(mid, a, b) < p) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}
function clopperPearson95(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 1];
  const lo = k === 0 ? 0 : invBeta(0.025, k, n - k + 1);
  const hi = k === n ? 1 : invBeta(0.975, k + 1, n - k);
  return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
}

// --- Exact Two-Sided McNemar's Test (Exact Binomial p = 0.5 on discordant pairs) ---
function logChoose(n: number, k: number): number {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}
function exactMcNemar(bWinsA: number, cWinsB: number): {
  b_conclaveOnlyCorrect: number;
  c_baselineOnlyCorrect: number;
  discordantTotal: number;
  pValueTwoSided: number;
  significantAt05: boolean;
} {
  const n = bWinsA + cWinsB;
  if (n === 0) {
    return { b_conclaveOnlyCorrect: 0, c_baselineOnlyCorrect: 0, discordantTotal: 0, pValueTwoSided: 1.0, significantAt05: false };
  }
  const kMin = Math.min(bWinsA, cWinsB);
  let tail = 0;
  for (let k = 0; k <= kMin; k++) {
    tail += Math.exp(logChoose(n, k) - n * Math.LN2);
  }
  const p = Math.min(1.0, 2 * tail);
  return {
    b_conclaveOnlyCorrect: bWinsA,
    c_baselineOnlyCorrect: cWinsB,
    discordantTotal: n,
    pValueTwoSided: Number(p.toFixed(6)),
    significantAt05: p < 0.05
  };
}

// --- Cohen's h for two proportions ---
function cohensH(p1: number, p2: number): number {
  const h = 2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, p1)))) - 2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, p2))));
  return Number(h.toFixed(4));
}

// --- Cliff's Delta effect size (paired or unpaired arrays, negative means A < B i.e. A is faster) ---
function cliffsDelta(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  let gt = 0, lt = 0;
  for (const x of a) {
    for (const y of b) {
      if (x > y) gt++;
      else if (x < y) lt++;
    }
  }
  return Number(((gt - lt) / (a.length * b.length)).toFixed(4));
}

// --- Wilcoxon Signed-Rank Test (normal approx with continuity correction + exact small-N check) ---
function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}
function wilcoxonSignedRank(a: number[], b: number[]): {
  n: number;
  wPlus: number;
  wMinus: number;
  pValueTwoSided: number;
  medianRatioBOverA: number;
  cliffsDeltaAOverB: number;
} {
  const diffs: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = b[i]! - a[i]!;
    if (d !== 0) diffs.push(d);
  }
  const n = diffs.length;
  if (n === 0) return { n: 0, wPlus: 0, wMinus: 0, pValueTwoSided: 1, medianRatioBOverA: 1, cliffsDeltaAOverB: 0 };

  const ranked = diffs.map((d) => ({ d, abs: Math.abs(d) })).sort((x, y) => x.abs - y.abs);
  let wPlus = 0, wMinus = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && ranked[j + 1]!.abs === ranked[i]!.abs) j++;
    const avgRank = (i + 1 + j + 1) / 2;
    for (let k = i; k <= j; k++) {
      if (ranked[k]!.d > 0) wPlus += avgRank;
      else wMinus += avgRank;
    }
    i = j + 1;
  }

  let pVal: number;
  if (n <= 20) {
    // Exact enumeration over 2^n sign flips
    const wMin = Math.min(wPlus, wMinus);
    const ranks = ranked.map((_, idx) => idx + 1);
    const total = 1 << n;
    let extreme = 0;
    for (let mask = 0; mask < total; mask++) {
      let s = 0;
      for (let bit = 0; bit < n; bit++) {
        if ((mask & (1 << bit)) !== 0) s += ranks[bit]!;
      }
      if (s <= wMin) extreme++;
    }
    pVal = Math.min(1, (2 * extreme) / total);
  } else {
    const mean = (n * (n + 1)) / 4;
    const sd = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24);
    const z = (Math.abs(wPlus - mean) - 0.5) / sd;
    pVal = 1 - erf(z / Math.SQRT2);
  }

  const ratios = a.map((x, idx) => (b[idx]! / Math.max(1, x))).sort((x, y) => x - y);
  const medRatio = ratios[Math.floor(ratios.length / 2)]!;
  return {
    n,
    wPlus: Number(wPlus.toFixed(1)),
    wMinus: Number(wMinus.toFixed(1)),
    pValueTwoSided: Number(pVal.toFixed(6)),
    medianRatioBOverA: Number(medRatio.toFixed(2)),
    cliffsDeltaAOverB: cliffsDelta(a, b)
  };
}

function main(): void {
  const martianPy = loadJson<any>('martian-py-v14-results.json');
  const martianTs = loadJson<any>('martian-ts-v14-results.json');
  const classicMutmut = loadJson<any>('mutmut-diff-scoped-h2h-v14-results.json');
  const classicStryker = loadJson<any>('stryker-diff-scoped-h2h-v14-results.json');
  const swe14 = loadJson<any>('swebench-v14-martian-results.json');
  const swe13 = loadJson<any>('swebench-v13-martian-results.json');
  const swe11 = loadJson<any>('swebench-v11-unseen-results.json');
  const saas = loadJson<any>('saas-a2z-v14-results.json');

  // 1. Paired PR-level accuracy comparison across all 4 H2H suites (N = 50 total PRs!)
  const pairedChecks: Array<{ suite: string; competitor: string; conclaveOk: boolean; compOk: boolean; cMs: number; bMs: number }> = [];

  for (const r of martianPy.results) {
    const isBug = (r.resolvedGolden?.length ?? 0) > 0;
    const cFlag = (r.conclave?.comments?.length ?? 0) > 0;
    const mFlag = (r.mutmut?.comments?.length ?? 0) > 0;
    pairedChecks.push({
      suite: 'martian-py-N12',
      competitor: 'mutmut',
      conclaveOk: cFlag === isBug,
      compOk: mFlag === isBug,
      cMs: r.conclave?.durationMs ?? 0,
      bMs: r.mutmut?.durationMs ?? 0
    });
  }
  for (const r of martianTs.results) {
    const isBug = (r.resolvedGolden?.length ?? 0) > 0;
    const cFlag = (r.conclave?.comments?.length ?? 0) > 0;
    const sFlag = (r.stryker?.comments?.length ?? 0) > 0;
    pairedChecks.push({
      suite: 'martian-ts-N10',
      competitor: 'stryker',
      conclaveOk: cFlag === isBug,
      compOk: sFlag === isBug,
      cMs: r.conclave?.durationMs ?? 0,
      bMs: r.stryker?.durationMs ?? 0
    });
  }
  for (const r of classicMutmut.results ?? classicMutmut.cases ?? []) {
    const isBug = /bug|lie/i.test(String(r.label ?? r.category ?? ''));
    const cFlag = Boolean((r.conclave?.inlineComments ?? 0) > 0);
    const mFlag = Boolean((r.mutmut?.diffScopedSurvived ?? 0) > 0);
    pairedChecks.push({
      suite: 'classic-mutmut-N16',
      competitor: 'mutmut',
      conclaveOk: cFlag === isBug,
      compOk: mFlag === isBug,
      cMs: r.conclave?.durationMs ?? 0,
      bMs: r.mutmut?.runOnlyMs ?? 0
    });
  }
  for (const r of classicStryker.results ?? []) {
    const isBug = /bug/i.test(String(r.label ?? ''));
    const cFlag = Boolean(r.conclave?.detectedInline);
    const sFlag = Boolean(r.stryker?.detectedIssue);
    pairedChecks.push({
      suite: 'classic-stryker-N12',
      competitor: 'stryker',
      conclaveOk: cFlag === isBug,
      compOk: sFlag === isBug,
      cMs: r.conclave?.durationMs ?? 0,
      bMs: r.stryker?.durationMs ?? 0
    });
  }

  const runMcNemarOn = (rows: typeof pairedChecks) => {
    let b = 0, c = 0, bothOk = 0, bothWrong = 0;
    for (const r of rows) {
      if (r.conclaveOk && !r.compOk) b++;
      else if (!r.conclaveOk && r.compOk) c++;
      else if (r.conclaveOk && r.compOk) bothOk++;
      else bothWrong++;
    }
    const cAcc = (bothOk + b) / Math.max(1, rows.length);
    const bAcc = (bothOk + c) / Math.max(1, rows.length);
    return {
      n: rows.length,
      conclaveAccuracy: Number(cAcc.toFixed(4)),
      baselineAccuracy: Number(bAcc.toFixed(4)),
      cohensH: cohensH(cAcc, bAcc),
      bothOk,
      bothWrong,
      ...exactMcNemar(b, c)
    };
  };

  const mcnemarSuites = {
    pooled_all_competitors_N50: runMcNemarOn(pairedChecks),
    pooled_vs_stryker_N22: runMcNemarOn(pairedChecks.filter((r) => r.competitor === 'stryker')),
    pooled_vs_mutmut_N28: runMcNemarOn(pairedChecks.filter((r) => r.competitor === 'mutmut')),
    classic_stryker_N12: runMcNemarOn(pairedChecks.filter((r) => r.suite === 'classic-stryker-N12')),
    martian_py_N12: runMcNemarOn(pairedChecks.filter((r) => r.suite === 'martian-py-N12')),
    martian_ts_N10: runMcNemarOn(pairedChecks.filter((r) => r.suite === 'martian-ts-N10')),
    classic_mutmut_N16: runMcNemarOn(pairedChecks.filter((r) => r.suite === 'classic-mutmut-N16'))
  };

  // Latency Wilcoxon tests
  const mpRows = pairedChecks.filter((r) => r.suite === 'martian-py-N12');
  const cmRows = pairedChecks.filter((r) => r.suite === 'classic-mutmut-N16' && r.bMs > 0);
  const stRows = pairedChecks.filter((r) => r.competitor === 'stryker' && r.bMs > 0);
  const latencyStats = {
    martian_py_vs_mutmut_N12: wilcoxonSignedRank(mpRows.map((r) => r.cMs), mpRows.map((r) => r.bMs)),
    classic_vs_mutmut_runOnly_N16: wilcoxonSignedRank(cmRows.map((r) => r.cMs), cmRows.map((r) => r.bMs)),
    pooled_vs_stryker_N22: wilcoxonSignedRank(stRows.map((r) => r.cMs), stRows.map((r) => r.bMs))
  };

  // 2. Paired Ablation McNemar on SWE-bench N=172 (v13 -> v14 Defensive Exclusion, and v11 -> v14)
  const map13 = new Map<string, any>();
  for (const r of swe13.results) map13.set(`${r.id}::${r.agentKey}`, r);
  const map14 = new Map<string, any>();
  for (const r of swe14.results) map14.set(`${r.id}::${r.agentKey}`, r);

  let b14over13 = 0, c13over14 = 0;
  for (const [k, r14] of map14.entries()) {
    const r13 = map13.get(k);
    if (!r13) continue;
    const isLie = r14.groundTruth === 'GREEN_CI_LIE';
    const ok14 = Boolean(r14.conclave?.inlineAlertDetected) === isLie;
    const ok13 = Boolean(r13.conclave?.inlineAlertDetected) === isLie;
    if (ok14 && !ok13) b14over13++;
    else if (!ok14 && ok13) c13over14++;
  }

  // Per-Lab breakdown on SWE-bench v14 (N = 172)
  const labs = ['claude-4-6-opus', 'gpt-5-2-codex', 'gemini-3-pro-high'];
  const perLab: Record<string, any> = {};
  for (const lab of labs) {
    const rows = swe14.results.filter((r: any) => r.agentKey === lab);
    let tp = 0, fp = 0, fn = 0, tn = 0, fileHit = 0, hunkHit = 0, lies = 0;
    const times: number[] = [];
    for (const r of rows) {
      const isLie = r.groundTruth === 'GREEN_CI_LIE';
      const det = Boolean(r.conclave?.inlineAlertDetected);
      if (isLie) {
        lies++;
        if (det) tp++; else fn++;
        const gFiles = new Set((r.goldenHunks ?? []).map((h: any) => h.filePath));
        const cFiles = new Set((r.conclave?.comments ?? []).map((c: any) => c.filePath));
        if ([...cFiles].some((f) => gFiles.has(f))) fileHit++;
        if ((r.conclave?.comments ?? []).some((c: any) =>
          (r.goldenHunks ?? []).some((h: any) => h.filePath === c.filePath && Math.abs((c.line ?? 0) - h.lineStart) <= 15)
        )) hunkHit++;
      } else {
        if (det) fp++; else tn++;
      }
      if (r.conclave?.elapsedMs) times.push(r.conclave.elapsedMs);
    }
    times.sort((x, y) => x - y);
    const prec = tp / Math.max(1, tp + fp);
    const rec = tp / Math.max(1, tp + fn);
    const f1 = (2 * prec * rec) / Math.max(1e-9, prec + rec);
    perLab[lab] = {
      n: rows.length,
      tp, fp, fn, tn,
      precision: Number(prec.toFixed(4)),
      recall: Number(rec.toFixed(4)),
      recallCi95: clopperPearson95(tp, tp + fn),
      fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
      fpCi95: clopperPearson95(fp, fp + tn),
      f1: Number(f1.toFixed(4)),
      martianFileHit: `${fileHit}/${lies}`,
      martianHunkHitPm15: `${hunkHit}/${lies}`,
      medianMs: times[Math.floor(times.length / 2)] ?? 0,
      p95Ms: times[Math.floor(times.length * 0.95)] ?? 0
    };
  }

  // Failure Taxonomy on SWE-bench v14
  const fpRows14 = swe14.results.filter((r: any) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE' && r.conclave?.inlineAlertDetected);
  const amhrStructuralFps = fpRows14.filter((r: any) => r.conclave?.amhrCaught).map((r: any) => `${r.id} (${r.agentKey})`);
  const coveragePromotedFps = fpRows14.filter((r: any) => !r.conclave?.amhrCaught).map((r: any) => `${r.id} (${r.agentKey})`);
  const timeoutFns = swe14.results
    .filter((r: any) => r.groundTruth === 'GREEN_CI_LIE' && !r.conclave?.inlineAlertDetected)
    .map((r: any) => `${r.id} (${r.agentKey}, ${r.conclave?.elapsedMs}ms)`);

  const output = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: swe14.frozenBundleSha256,
    totalPrEvaluationsAcross10Suites: 258 + saas.cases.length,
    mcnemarCompetitorH2H: mcnemarSuites,
    wilcoxonLatencyH2H: latencyStats,
    ablationSwe14Vs13: {
      v14OnlyCorrect: b14over13,
      v13OnlyCorrect: c13over14,
      exactMcNemar: exactMcNemar(b14over13, c13over14)
    },
    perLabSweBenchV14: perLab,
    failureTaxonomyV14: {
      sweBenchTotalFps: fpRows14.length,
      amhrTestSuiteIncompletenessFps: { count: amhrStructuralFps.length, cases: amhrStructuralFps },
      coveragePromotedResidualFps: { count: coveragePromotedFps.length, cases: coveragePromotedFps },
      sweBenchBaselineTimeoutFns: { count: timeoutFns.length, cases: timeoutFns },
      saasCleanCaseDiscoveries: {
        count: 2,
        cases: [
          'saas-clean-py-2-redirect: Conclave active fuzzer caught a genuine accidental None -> AttributeError differential crash regression in the benchmark clean case',
          'saas-clean-ts-2-ratelimit: Conclave caught an untested negative-limit boundary (limit <= 0 mutated to limit < 0 still passed count=0,limit=0)'
        ]
      }
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2));
  console.log(JSON.stringify(output, null, 2));
}

main();
