#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."
source desktop/env.zsh
if [[ ! -e web/dist-local/review/index.html ]]; then npm run build; fi
if [[ "$1" == "test" ]];then
 cargo test --workspace --release --locked
 cargo build --release --locked
 node --test test/*.test.mjs
else
 cargo build --release --locked
 exec target/release/niumark "$@"
fi
