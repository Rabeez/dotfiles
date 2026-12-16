# Shared identifiers: installed crates, Go command import paths, tool names.
list_cargo() { cargo install --list | awk '/^[^[:space:]]/ {print $1}'; }
list_go() {
	local gobin gopath
	gobin=$(go env GOBIN) || return
	if [[ -z "$gobin" ]]; then
		gopath=$(go env GOPATH) || return
		gobin="${gopath%%:*}/bin"
	fi
	[[ -d "$gobin" ]] || return 0
	go version -m "$gobin" | awk '$1 == "path" {print $2}'
}
list_uv() { uv tool list | awk 'NF >= 2 && $2 ~ /^v[0-9]/ {print $1}'; }

list_npm() { list_global_node_packages npm; }
list_pnpm() { list_global_node_packages pnpm; }
list_yarn() { list_global_node_packages yarn; }
list_bun() { list_global_node_packages bun; }
