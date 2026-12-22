#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/tc/node/bin:$HOME/tc/mutmut-venv/bin:$PATH"
"$HOME/tc/mutmut-venv/bin/python" --version
cd /mnt/n/codeauthmcp
node bench/run-mutmut-diff-scoped-h2h.mjs
