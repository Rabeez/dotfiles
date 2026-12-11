#!/usr/bin/env bash
# Shared global package discovery for JavaScript package managers.

parse_node_dependency_json() {
	node -e '
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => input += chunk);
process.stdin.on("end", () => {
  const data = JSON.parse(input);
  if (data?.error) process.exit(1);
  const roots = Array.isArray(data) ? data : [data];
  const names = new Set();
  for (const root of roots) {
    for (const key of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const name of Object.keys(root[key] || {})) names.add(name);
    }
  }
  process.stdout.write([...names].sort().join("\n"));
});'
}

list_global_node_packages() {
	local manager="$1"
	local output root version

	case "$manager" in
	npm)
		root="$(npm root --global 2>/dev/null)" || return 1
		[[ -d "$root" ]] || return 0
		output="$(npm list --global --depth=0 --json)" || return 1
		[[ -n "$output" ]] || return 1
		printf '%s' "$output" | parse_node_dependency_json
		;;
	pnpm)
		root="$(pnpm root --global 2>/dev/null)" || return 1
		[[ -d "$root" ]] || return 0
		output="$(pnpm list --global --depth=0 --json)" || return 1
		[[ -n "$output" ]] || return 1
		printf '%s' "$output" | parse_node_dependency_json
		;;
	yarn)
		version="$(yarn --version 2>/dev/null)" || return 1
		[[ "${version%%.*}" == "1" ]] || return 1
		output="$(yarn global list --depth=0 --json)" || return 1
		[[ -n "$output" ]] || return 1
		printf '%s' "$output" | node -e '
const readline = require("readline");
const names = new Set();
const lines = readline.createInterface({ input: process.stdin });
lines.on("line", line => {
  try {
    const event = JSON.parse(line);
    for (const tree of event.data?.trees || []) {
      const separator = tree.name.lastIndexOf("@");
      if (separator > 0) names.add(tree.name.slice(0, separator));
    }
  } catch {}
});
lines.on("close", () => process.stdout.write([...names].sort().join("\n")));'
		;;
	bun)
		root="${BUN_INSTALL:-$HOME/.bun}/install/global/package.json"
		[[ -f "$root" ]] || return 0
		bun -e '
const pkg = await Bun.file(process.argv[1]).json();
const names = new Set();
for (const key of ["dependencies", "devDependencies", "optionalDependencies"]) {
  for (const name of Object.keys(pkg[key] || {})) names.add(name);
}
process.stdout.write([...names].sort().join("\n"));' "$root"
		;;
	*) return 1 ;;
	esac
}
