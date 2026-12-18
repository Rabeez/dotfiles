#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/../.." && pwd)"
source "$SCRIPT_DIR/../lib/homebrew_path.sh"
dotfiles_homebrew_path
auth=true
check_only=false
case "$#:${1-}" in
0:) ;;
1:--skip-auth) auth=false ;;
1:--check) check_only=true ;;
1:-h | 1:--help)
	printf 'Usage: %s [--skip-auth | --check]\nDeploy, install, patch, verify and configure the two Pi providers.\n' "$0"
	exit 0
	;;
*)
	printf 'Unknown arguments; see --help.\n' >&2
	exit 2
	;;
esac
agent_dir="${PI_CODING_AGENT_DIR:-${PI_AGENT_DIR:-$HOME/.pi/agent}}"
export PI_CODING_AGENT_DIR="$agent_dir"
npm_dir="$agent_dir/npm"
settings_file="$agent_dir/settings.json"
settings_template="$agent_dir/settings.template.json"

for command in pi npm node python3 git; do
	command -v "$command" >/dev/null 2>&1 || {
		printf '%s is not installed\n' "$command" >&2
		exit 1
	}
done
# Old fnm Node versions can satisfy Pi's broad engine range yet fail loading
# current dependencies (undici requires zstd support). Prefer installed Brew Node.
if ! node -e 'if (!require("node:zlib").createZstdDecompress) process.exit(1)' 2>/dev/null; then
	node_prefix="$(brew --prefix node 2>/dev/null || true)"
	if [[ -n "$node_prefix" && -x "$node_prefix/bin/node" ]]; then
		export PATH="$node_prefix/bin:$PATH"
	fi
	node -e 'if (!require("node:zlib").createZstdDecompress) process.exit(1)' || {
		printf 'Pi setup requires a current Node LTS release (24+ recommended).\n' >&2
		exit 1
	}
fi
# Refuse an unsupported Homebrew update before modifying user configuration.
host_paths=$(node "$SCRIPT_DIR/../lib/pi_host_modules.cjs" "$(command -v pi)" "${HOMEBREW_PREFIX:-}/opt/pi-coding-agent")
host_agent_dir=$(printf '%s\n' "$host_paths" | sed -n '1p')
host_tui_dir=$(printf '%s\n' "$host_paths" | sed -n '2p')
host_codemode_dir=$(printf '%s\n' "$host_paths" | sed -n '3p')
python3 "$SCRIPT_DIR/../lib/patch_pi_mcp.py" --check "$host_agent_dir"
python3 "$SCRIPT_DIR/../lib/patch_pi_kitty_rows.py" --check "$host_agent_dir"
if $check_only; then exit 0; fi
# Refresh the shared launch fields before deploying Pi's tracked config.
python3 "$REPO/custom_agent_stuff/sync_config.py" mcp
python3 "$REPO/custom_agent_stuff/sync_config.py" lsp

# Deploy tracked configuration before looking for the settings template. Link
# files individually so Pi can still create runtime files in these directories.
python3 "$SCRIPT_DIR/../lib/deploy_pi.py" "$REPO" "$agent_dir"
[[ -f "$settings_template" ]] || {
	printf 'Pi settings template not found: %s\n' "$settings_template" >&2
	exit 1
}

# Preserve Pi-owned runtime fields such as deviceId and lastChangelogVersion.
node - "$settings_template" "$settings_file" <<'JS'
const fs = require("node:fs");
const template = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let current = {};
try { current = JSON.parse(fs.readFileSync(process.argv[3], "utf8")); }
catch (error) { if (error.code !== "ENOENT") throw error; }
fs.writeFileSync(process.argv[3], JSON.stringify({ ...current, ...template }, null, 2) + "\n");
JS

# `list` only lists packages; install actually resolves the declared plugins.
node -e '
const s = require(process.argv[1]);
for (const spec of s.packages || []) console.log(typeof spec === "string" ? spec : spec.source);
' "$settings_file" | while IFS= read -r spec; do
	pi install "$spec"
done
npm install --prefix "$agent_dir" --package-lock=false --no-save
pi_diff_spec="$(node -e '
const settings = require(process.argv[1]);
const spec = settings.packages?.map((entry) => typeof entry === "string" ? entry : entry.source).find((entry) => entry.startsWith("npm:@heyhuynhgiabuu/pi-diff@"));
if (!spec) process.exit(1);
process.stdout.write(spec.slice(4));
' "$settings_file")"
npm install --prefix "$npm_dir" --save-exact --package-lock=true --legacy-peer-deps "$pi_diff_spec"

# Reapply pinned package patches after installs, before Pi loads them.
python3 "$SCRIPT_DIR/../lib/patch_pi_lsp.py" "$npm_dir/node_modules/pi-lsp"
python3 "$SCRIPT_DIR/../lib/patch_pi_fleet.py" "$npm_dir/node_modules/pi-subagents"
python3 "$SCRIPT_DIR/../lib/patch_pi_quotas.py" "$npm_dir/node_modules/@latentminds/pi-quotas"

python3 "$SCRIPT_DIR/../lib/patch_pi_mcp.py" "$host_agent_dir"
python3 "$SCRIPT_DIR/../lib/patch_pi_kitty_rows.py" "$host_agent_dir"
# Both repo extensions and pi-diff's native import() resolve against this
# ancestor node_modules. Don't install a second SDK inside the plugin.
local_host_modules="$agent_dir/node_modules/@earendil-works"
mkdir -p "$local_host_modules"
ln -sfn "$host_agent_dir" "$local_host_modules/pi-coding-agent"
ln -sfn "$host_tui_dir" "$local_host_modules/pi-tui"
ln -sfn "$host_codemode_dir" "$local_host_modules/pi-codemode"
# Node resolves symlinked extensions relative to the repository source tree.
source_agent_dir="$(cd "$REPO/.pi/agent" && pwd)"
if [[ "$source_agent_dir" != "$(cd "$agent_dir" && pwd)" && ! -e "$source_agent_dir/node_modules" ]]; then
	ln -s "$agent_dir/node_modules" "$source_agent_dir/node_modules"
fi
npm run --prefix "$agent_dir" typecheck
# Pi can print loader errors while still exiting successfully for --help.
startup_stderr=''
if ! startup_stderr=$(PI_OFFLINE=1 pi --help 2>&1 >/dev/null) ||
	printf '%s\n' "$startup_stderr" | grep -qi 'failed to load'; then
	printf 'Pi startup smoke test failed.\n%s\n' "$startup_stderr" >&2
	exit 1
fi
if [[ -n "$startup_stderr" ]]; then printf '%s\n' "$startup_stderr" >&2; fi
if $auth; then
	bash "$SCRIPT_DIR/pi_auth.sh"
fi
printf 'Pi configuration installed and typechecked.\n'
