<!-- CONCLAVE:START -->
## Conclave Pre-Commit & Pre-PR Verification Gate

Before running `git commit`, `git push`, or creating a pull request (`gh pr create`):
1. Ask the user: **"Would you like me to run Conclave verification on this diff before committing/opening the PR?"** (or run it directly if the user has already opted in).
2. Run `conclave_check_diff` via MCP (or `npx @conclave/check-diff --diff main --markdown`) so Tier-0 zero-LLM verification (`$0.0000`) checks for untested branches, weak tests, differential crashes, and spec mismatches.
3. Report a visible one-line verification receipt to the user: `Conclave verified: <kill>% mutant kill · <N> proven bugs · $0.0000`.
<!-- CONCLAVE:END -->
