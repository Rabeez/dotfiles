dotfiles_personal_secrets() {
    # Don't include local credentials in a shell trace.
    emulate -L zsh
    unsetopt xtrace
    _load_secret() { [[ -f "$1" ]] && cat "$1" || echo ""; }
    export OPENAI_API_KEY=$(_load_secret "$HOME"/dotfiles/Secrets/openai_api_key)
    export OPENAI_API_KEY_PRO=$(_load_secret "$HOME"/dotfiles/Secrets/openai_api_key_pro)
    export GOOGLE_API_KEY=$(_load_secret "$HOME"/dotfiles/Secrets/google_api_key)
    export ANTHROPIC_API_KEY=$(_load_secret "$HOME"/dotfiles/Secrets/anthropic_api_key)
    export DEEPSEEK_API_KEY=$(_load_secret "$HOME"/dotfiles/Secrets/deepseek_api_key)
    export BACKBLAZE_API_KEY=$(_load_secret "$HOME"/dotfiles/Secrets/backblaze_api_key)
    export OPENCODE_API_KEY=$(_load_secret "$HOME"/dotfiles/Secrets/opencode_api_key)
    export OPENROUTER_API_KEY=$(_load_secret "$HOME"/dotfiles/Secrets/openrouter_api_key)
}

dotfiles_personal_defaults() {
    # Enable the Zed notebook development workflow used by the shared config.
    export LOCAL_NOTEBOOK_DEV=1
}
