# Ready-to-Run Commands to File Our 3 Verified Bugs Upstream (60 Seconds)

Every bug below was reproduced on unmodified latest upstream `HEAD` and verified via `pnpm run verify:real-bugs`.
Run these commands from your own authenticated GitHub CLI (`gh auth status`) to file public upstream Issues/PRs and obtain maintainer-verified links:

## 1. `psf/requests` (`HEAD 3c7baaa`) — `guess_filename()` `bytes` Pseudo-Filename Bug

```bash
gh issue create --repo psf/requests \
  --title "guess_filename() fails to ignore <...> pseudo-filenames when obj.name is bytes" \
  --body-file contrib/real-world-bugs/01-psf-requests-guess-filename-bytes-bug.md
```

Optional PR branch from a fork:
```bash
git clone https://github.com/<YOUR_USER>/requests.git && cd requests
git checkout -b fix/guess-filename-bytes-pseudo-name
git apply /path/to/contrib/real-world-bugs/01-psf-requests-guess-filename-bytes-bug.patch
pytest tests/test_utils.py
```

## 2. `jmespath/jmespath.py` (`HEAD 2812594`) — `contains()` `TypeError` Crash & `bool`/`int` Confusion

```bash
gh issue create --repo jmespath/jmespath.py \
  --title "contains() crashes with unhandled TypeError on (str, non-str) and conflates bool/int in arrays" \
  --body-file contrib/real-world-bugs/02-jmespath-contains-crash-and-bool-confusion.md
```

## 3. `jmespath/jmespath.py` (`HEAD 2812594`) — Mixed Number/String Order Comparison `TypeError` Crash

```bash
gh issue create --repo jmespath/jmespath.py \
  --title "Mixed number/string order comparison (a < b) crashes with unhandled TypeError instead of returning None" \
  --body-file contrib/real-world-bugs/03-jmespath-mixed-order-comparison-crash.md
```
