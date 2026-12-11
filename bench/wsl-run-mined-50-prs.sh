#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/tc/node/bin:$HOME/tc/go/bin:$HOME/tc/mutmut-venv/bin:$PATH"
cd /mnt/n/codeauthmcp
node bench/run-mined-real-prs-bench.mjs
