# Contributing

Use a `codex/`-prefixed branch, keep changes narrowly scoped, and add a regression test for every defect. Run `pnpm run typecheck`, `pnpm run lint`, and `pnpm test` before opening a pull request.

Do not submit credentials, proprietary source, copied website assets, scraped session material, or provider-terms workarounds. Security-sensitive changes need threat-model updates and adversarial tests. New adapters need an official-docs citation, pinned-version policy, the shared conformance suite, cancellation coverage, secret-redaction coverage, and fan-out containment coverage.

Report security vulnerabilities privately as described in `SECURITY.md`; do not open public issues for them.
