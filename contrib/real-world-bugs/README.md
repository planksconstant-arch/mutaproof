# Real Unfixed Bugs Found on Latest `HEAD` of Famous Open-Source Repositories

Every bug documented here was surfaced by auditing surviving-mutant / under-tested branches identified by **Conclave** (`conclave-ach-hybrid-v2`), then **reproduced live on the latest upstream `HEAD` commit**, checked against existing GitHub issues, and paired with a **verified minimal fix + regression test** tested against the upstream repository's full `pytest` suite.

> **Strict Honesty Standard:** Unlike our test-gap PRs in [`../upstream-prs/`](../upstream-prs/README.md), every item below is a **genuine, currently unfixed production code bug** on upstream `HEAD` (an unhandled `TypeError` crash or broken return value). Where Conclave also independently rediscovered an already-open upstream issue (e.g., `psf/requests` #7629), we cite the existing issue explicitly and do **not** claim novel discovery.

| # | Repository (`HEAD` SHA) | File & Line | Bug Class | Live Repro on `HEAD` | Fix Verified vs Upstream `pytest` |
| :---: | :--- | :--- | :--- | :--- | :---: |
| 1 | **`psf/requests`** (`3c7baaa`, 2026-10-26) | `src/requests/utils.py:286` (`guess_filename`) | Python 3 `bytes` indexing (`int != str` always `True`) | `guess_filename(SimpleNamespace(name=b"<stdin>"))` returns `b"<stdin>"` instead of `None` | **VERIFIED** (`230 passed` · [report](./01-psf-requests-guess-filename-bytes-bug.md) / [patch](./01-psf-requests-guess-filename-bytes-bug.patch)) |
| 2 | **`jmespath/jmespath.py`** (`2812594`, 2026-01-22) | `jmespath/functions.py:215` (`_func_contains`) | Unhandled `TypeError` crash + bool/int spec violation | `contains(a, \`123\`)` on string crashes with `TypeError`; `contains(\`[true]\`, \`1\`)` returns `True` | **VERIFIED** (`993 passed` · [report](./02-jmespath-contains-crash-and-bool-confusion.md) / [patch](./02-jmespath-contains-crash-and-bool-confusion.patch)) |
| 3 | **`jmespath/jmespath.py`** (`2812594`, 2026-01-22) | `jmespath/visitor.py:155` (`visit_comparator`) | Unhandled `TypeError` crash on mixed number/string order comparison | `jmespath.search('a < b', {'a': 1, 'b': '2'})` crashes with `TypeError` instead of returning `None` | **VERIFIED** (`992 passed` · [report](./03-jmespath-mixed-order-comparison-crash.md) / [patch](./03-jmespath-mixed-order-comparison-crash.patch)) |

*Also independently rediscovered on `psf/requests` `HEAD 3c7baaa` during the same audit: `src/requests/utils.py:133` (`proxy_bypass_registry` unanchored `re.match` allowing suffix domain proxy bypass like `internal.com.evil.com`), which already corresponds to open upstream issue [`psf/requests#7629`](https://github.com/psf/requests/issues/7629).*

## Reproduce & Verify Locally

```bash
node contrib/real-world-bugs/verify-real-bugs.mjs
```
