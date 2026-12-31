#!/bin/zsh
set -eu
cd "$(dirname "$0")"
exec zsh desktop/run.zsh desktop
