#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# Installs only the pinned parser; no lifecycle scripts or LSP downloads.
npm ci --ignore-scripts --prefix "$HERE"
npm test --prefix "$HERE"
