# Staged Upstream OSS Test-Gap Contributions (`contrib/upstream-prs/`)

Every patch in this directory was discovered by running Conclave's diff-scoped Python AST mutation gate against popular public OSS repositories, **manually triaged** to separate genuine test gaps from equivalent mutants and code bugs, and empirically verified against the upstream repository's own `pytest` suite.

> **Honest Provenance:** These patches are staged and verified locally against clean clones of the upstream repositories. They are **test-gap PRs** (not claimed as production vulnerabilities), and status is tracked honestly as `staged / ready to open upstream` until submitted and merged by upstream maintainers.

| # | Repository | Target File & Surviving Mutant | Classification | Patch & PR Draft | Upstream `pytest` + Mutant Kill Verified |
| :---: | :--- | :--- | :--- | :--- | :---: |
| 1 | `pallets/itsdangerous` | `src/itsdangerous/signer.py:232` (`False -> True` in `except Exception`) & `:153` (`salt is not None`) | Genuine test gap | [patch](./01-pallets-itsdangerous-signer-tests.patch) / [draft](./01-pallets-itsdangerous-signer-tests.md) | Verified (`17/17 = 100.0%`, `0` survivors) |
| 2 | `pallets/markupsafe` | `src/markupsafe/__init__.py:247` (`rv.__class__ is not cls`) *(line 230 triaged as equivalent mutant)* | Genuine test gap | [patch](./02-pallets-markupsafe-subclass-escape-test.patch) / [draft](./02-pallets-markupsafe-subclass-escape-test.md) | Verified (`13/14 = 92.9%`, line 247 killed) |
