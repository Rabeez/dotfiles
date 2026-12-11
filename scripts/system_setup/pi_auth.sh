#!/usr/bin/env bash
# Internal provider setup, called by setup_pi.sh.
set -euo pipefail

prompt_yes() {
	local reply
	[[ -t 0 ]] || return 1
	printf '%s [y/N] ' "$1" >&2
	IFS= read -r reply || return 1
	[[ "$reply" == [yY] || "$reply" == [yY][eE][sS] ]]
}

if pi auth check --provider openai-codex --no-refresh >/dev/null 2>&1; then
	printf 'OpenAI Codex: existing login is available.\n'
elif prompt_yes 'OpenAI Codex: start browser sign-in now?'; then
	pi auth login openai-codex || printf 'Sign-in did not complete. Retry with: pi auth login openai-codex\n' >&2
else
	printf 'OpenAI Codex: sign in later with pi auth login openai-codex.\n'
fi

opencode_ready() {
	local file="$HOME/dotfiles/Secrets/opencode_api_key" key="${OPENCODE_API_KEY:-}"
	if [[ -z "$key" && -s "$file" && -r "$file" ]]; then
		key="$(<"$file")"
	fi
	OPENCODE_API_KEY="$key" pi auth check --provider opencode --no-refresh >/dev/null 2>&1
}

if opencode_ready; then
	printf 'OpenCode Zen/Go: credentials available.\n'
else
	printf 'OpenCode Zen/Go: save the API key in ~/dotfiles/Secrets/opencode_api_key (ignored by Git; permissions 600).\n'
	if prompt_yes 'Check again after adding the key in another terminal?' && opencode_ready; then
		printf 'OpenCode Zen/Go: credentials available. Open a new Zsh shell to load the key.\n'
	else
		printf 'Finish later: add the key, open a new Zsh shell, then run pi auth check --provider opencode.\n'
	fi
fi
