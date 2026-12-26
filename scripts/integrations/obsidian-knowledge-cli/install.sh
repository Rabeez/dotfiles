#!/usr/bin/env sh
# Pack a pinned graph backend and install the two binaries with npm global.
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
case ${1-} in
  '') ;;
  --help|-h) printf '%s\n' 'Usage: install.sh [--help]' 'Uses Homebrew Node/npm for standalone installs when available. Does not read or write the vault.'; exit 0 ;;
  *) printf 'Unknown argument: %s\n' "$1" >&2; exit 2 ;;
esac
# Setup already selected its managed fnm runtime.
if [ "${DOTBACKUP_MANAGED_NODE:-}" != 1 ]; then
  for prefix in "${HOMEBREW_PREFIX:-/opt/homebrew}" /usr/local; do
    if [ -x "$prefix/bin/brew" ] && [ -x "$prefix/bin/node" ] && [ -x "$prefix/bin/npm" ]; then
      export PATH="$prefix/bin:$PATH"
      break
    fi
  done
fi
for tool in git node npm; do
  command -v "$tool" >/dev/null 2>&1 || { printf '%s is required\n' "$tool" >&2; exit 1; }
done
node -e 'if (+process.versions.node.split(".")[0]<22) { console.error("Use Node 22 or newer."); process.exit(1); }'
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
rev=1d2481ece87807f2f695b8853a790b8c8aa62b29
up="$work/upstream"
pkg="$work/package"
mkdir -p "$pkg/knowledge-graph/src" "$pkg/bin"
git init -q "$up"
git -C "$up" fetch -q --depth=1 https://github.com/obra/knowledge-graph.git "$rev"
test "$(git -C "$up" rev-parse FETCH_HEAD)" = "$rev"
git -C "$up" checkout -q --detach FETCH_HEAD
git -C "$up" apply "$here/knowledge-graph.patch"
cp -R "$up/src/cli" "$up/src/lib" "$pkg/knowledge-graph/src/"
rm -f -- "$pkg/knowledge-graph/src/lib/writer.ts"
printf '%s\n' "https://github.com/obra/knowledge-graph/tree/$rev" > "$pkg/knowledge-graph/UPSTREAM"
cp "$here/package.json" "$here/npm-shrinkwrap.json" "$pkg/"
cp -p "$here/bin/"*.mjs "$pkg/bin/"
(cd "$pkg" && npm pack --ignore-scripts --pack-destination "$work" >/dev/null)
set -- "$work"/*.tgz
[ "$#" -eq 1 ] && [ -f "$1" ]
SHARP_IGNORE_GLOBAL_LIBVIPS=1 npm install --global --no-audit --no-fund "$1"
"$(npm prefix --global)/bin/obsidian-knowledge-graph" --help >/dev/null
"$(npm prefix --global)/bin/obsidian-note-search" --help >/dev/null
