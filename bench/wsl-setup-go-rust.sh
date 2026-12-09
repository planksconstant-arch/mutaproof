#!/usr/bin/env bash
set -euo pipefail
mkdir -p "$HOME/tc"
echo "CC_CHECK=$(command -v gcc || command -v cc || echo NONE)"
if [ ! -x "$HOME/tc/node/bin/node" ]; then
  echo "Installing Node 22.15.0 linux-x64..."
  curl -sSL https://nodejs.org/dist/v22.15.0/node-v22.15.0-linux-x64.tar.xz | tar -xJ -C "$HOME/tc"
  rm -rf "$HOME/tc/node"
  mv "$HOME/tc/node-v22.15.0-linux-x64" "$HOME/tc/node"
fi
if [ ! -x "$HOME/tc/go/bin/go" ]; then
  echo "Installing Go 1.27.5 linux-amd64..."
  rm -rf "$HOME/tc/go"
  curl -sSL https://go.dev/dl/go1.27.5.linux-amd64.tar.gz | tar -xz -C "$HOME/tc"
fi
if [ ! -x "$HOME/.cargo/bin/cargo" ]; then
  echo "Installing Rust stable minimal linux-x86_64..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --no-modify-path
fi
export PATH="$HOME/tc/node/bin:$HOME/tc/go/bin:$HOME/.cargo/bin:$PATH"
node -v
go version
rustc --version
cargo --version
