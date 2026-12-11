#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/tc/node/bin:$HOME/tc/mutmut-venv/bin:$PATH"
"$HOME/tc/mutmut-venv/bin/pip" install -q --force-reinstall click
cd /mnt/n/codeauthmcp
node bench/run-mutmut-h2h.mjs

