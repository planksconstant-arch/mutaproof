#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/tc/node/bin:$PATH"
if [ ! -d "$HOME/tc/swebench-venv" ]; then
  python3 -m venv "$HOME/tc/swebench-venv"
  "$HOME/tc/swebench-venv/bin/pip" install -q --upgrade pip setuptools pytest mpmath urllib3 charset-normalizer idna certifi werkzeug jinja2 itsdangerous click blinker pluggy iniconfig packaging attrs pytest-httpbin pytest-mock trustme
else
  "$HOME/tc/swebench-venv/bin/pip" install -q setuptools pytest-httpbin pytest-mock trustme || true
fi
cd /mnt/n/codeauthmcp
node bench/run-swebench-opus-eval.mjs
