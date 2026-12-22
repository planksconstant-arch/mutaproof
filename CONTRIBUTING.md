# Contributing

Keep changes narrowly scoped, add a unit test in `packages/check-diff/test/check-diff.test.ts` for every engine defect or precision rule, and run:

```bash
pnpm run build && pnpm run bundle:standalone && pnpm run lint && pnpm test
```

## Scientific & Benchmark Hygiene

- **Strict Binary Freeze:** Never modify `packages/check-diff/src/` after starting a benchmark run. Record and assert the exact SHA-256 of `packages/check-diff/dist/conclave-diff.cjs` inside every benchmark harness.
- **Hold-Out Discipline:** Keep seen-set ablations strictly separated from disjoint held-out evaluations, report exact Clopper-Pearson 95% confidence intervals on all proportions, and disclose negative results and baseline failures transparently.
- **Security:** Never submit credentials or secrets. Security-sensitive changes require updates to `docs/THREAT_MODEL.md` and `bench/run-red-team-pr-corpus.ts`. Report vulnerabilities privately as described in `SECURITY.md`.
