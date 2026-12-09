#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/tc/node/bin:$HOME/tc/go/bin:$HOME/.cargo/bin:$PATH"
cd /mnt/n/codeauthmcp
node bench/run-go-rust-live-bench.mjs
