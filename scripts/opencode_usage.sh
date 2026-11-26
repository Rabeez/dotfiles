#!/usr/bin/env bash
# Backward-compatible entry point, backed by the same current reporting code.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$SCRIPT_DIR/agent_usage.sh" --agent opencode "$@"
