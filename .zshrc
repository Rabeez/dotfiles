# Personal macOS recipe. See docs/setup-new-mac.md before opening this shell on a new Mac.
# Keep per-pane environment here: tmux starts non-login shells.
source "$HOME/.config/zsh/core.zsh"
dotfiles_shell_env
source "$XDG_CONFIG_HOME/zsh/macos.zsh"
source "$XDG_CONFIG_HOME/zsh/dev.zsh"
source "$XDG_CONFIG_HOME/zsh/commands.zsh"
source "$XDG_CONFIG_HOME/zsh/interactive.zsh"
source "$XDG_CONFIG_HOME/zsh/theme.zsh"
source "$XDG_CONFIG_HOME/zsh/terminal.zsh"
source "$XDG_CONFIG_HOME/zsh/personal.zsh"

dotfiles_user_paths
dotfiles_homebrew
dotfiles_language_paths
dotfiles_utility_paths
dotfiles_fnm
dotfiles_local_neovim
dotfiles_dev_paths
dotfiles_macos_build
dotfiles_personal_defaults
dotfiles_personal_secrets
dotfiles_history
dotfiles_flow_control

dotfiles_homebrew_completions
dotfiles_completion
# Rex is installed separately from Mac setup.
if (( $+commands[rex] )); then
    source <(rex completion zsh)
fi
dotfiles_rex_osc7
eval "$(zoxide init zsh --cmd cd)"
eval "$(pixi completion --shell zsh)"

dotfiles_theme_init
dotfiles_theme_refresh_on_prompt
dotfiles_startup_banner

# Keep upstream code at top level. fzf owns Tab and delegates to fzf-tab;
# vi-mode must finish initialization before the fzf and Starship bindings.
dotfiles_plugin_paths
dotfiles_vi_settings
source "${dotfiles_zsh_plugin[zsh-vi-mode]}"
source "${dotfiles_zsh_plugin[fzf-tab]}"
dotfiles_fzf_settings
source <(fzf --zsh)
source "${dotfiles_zsh_plugin[zsh-autosuggestions]}"
source "${dotfiles_zsh_plugin[fast-syntax-highlighting]}"
eval "$(starship init zsh)"
eval "$(command wt config shell init zsh)"

dotfiles_macos_commands
dotfiles_command_defaults
dotfiles_aliases
