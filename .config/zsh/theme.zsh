_set_cli_theme_env() {
    if [[ "$1" == "light" ]]; then
        export DIFF_THEME="catppuccin-latte"
    else
        export DIFF_THEME="catppuccin-mocha"
    fi
    local markdown_style="$XDG_CONFIG_HOME/glow/$DIFF_THEME.json"
    if [[ -r "$markdown_style" ]]; then
        export GLAMOUR_STYLE="$markdown_style"
    fi
}

_dotfiles_theme_mode() {
    local state="$HOME/.local/state/theme-mode"
    if [[ -f "$state" ]]; then
        printf '%s\n' "$(<"$state")"
    else
        printf 'dark\n'
    fi
}

_dotfiles_vivid_mtime() {
    if [[ -r "$_vivid_cache" ]]; then
        gstat -c %Y "$_vivid_cache"
    fi
}

_dotfiles_fzf_theme() {
    local fzf_color_opts
    source "$HOME/dotfiles/scripts/global_theme_switcher/fzf-${1}.sh" || return
    export FZF_DEFAULT_OPTS="$fzf_color_opts --multi --border"
    # fzf-tab ignores FZF_DEFAULT_OPTS by default. Give it colors, not layout flags.
    zstyle ':fzf-tab:*' fzf-flags ${(z)fzf_color_opts}
}

dotfiles_theme_init() {
    typeset -g _current_theme="$(_dotfiles_theme_mode)"
    _dotfiles_fzf_theme "$_current_theme"
    _set_cli_theme_env "$_current_theme"

    source "$HOME/dotfiles/scripts/global_theme_switcher/vivid_cache.sh"
    typeset -g _vivid_cache="$(vivid_cache_path)"
    vivid_cache_ensure "$_current_theme"
    if [[ -r "$_vivid_cache" ]]; then
        export LS_COLORS="$(<"$_vivid_cache")"
    fi
    typeset -g _ls_colors_mtime="$(_dotfiles_vivid_mtime)"
}

# The switcher publishes the mode after regenerating the cache. On a mode
# change, re-read the cache even if both writes have the same mtime in seconds.
_refresh_theme_env() {
    local current_mtime="$(_dotfiles_vivid_mtime)" now_theme="$(_dotfiles_theme_mode)"
    if [[ "$current_mtime" != "$_ls_colors_mtime" || "$now_theme" != "$_current_theme" ]]; then
        [[ -r "$_vivid_cache" ]] && export LS_COLORS="$(<"$_vivid_cache")"
        _ls_colors_mtime="$current_mtime"
    fi
    if [[ "$now_theme" != "$_current_theme" ]]; then
        _dotfiles_fzf_theme "$now_theme"
        _set_cli_theme_env "$now_theme"
        _current_theme="$now_theme"
    fi
}

dotfiles_theme_refresh_on_prompt() {
    autoload -Uz add-zsh-hook
    add-zsh-hook precmd _refresh_theme_env
}

dotfiles_startup_banner() {
    [[ -z "$REX_BLOCK" && -z "$TMUX" ]] || return 0
    local CLR_BORDER CLR_CONTENTS CLR_RESET
    local -a ART
    local oneline
    if [[ "$_current_theme" == "light" ]]; then
        CLR_BORDER="\033[38;2;114;135;253m"
        CLR_CONTENTS="\033[38;2;30;102;245m"
    else
        CLR_BORDER="\033[38;2;180;190;254m"
        CLR_CONTENTS="\033[38;2;137;180;250m"
    fi
    CLR_RESET="\033[0m"

    # ASCII Art with embedded ANSI codes
    ART=(
        ""
        "${CLR_BORDER}.·:'''''''''''''''''''':·.${CLR_RESET}"
        "${CLR_BORDER}: :${CLR_RESET}                    ${CLR_BORDER}: :${CLR_RESET}"
        "${CLR_BORDER}: :  ${CLR_CONTENTS}██████╗ ██████╗${CLR_BORDER}   : :${CLR_RESET}"
        "${CLR_BORDER}: :  ${CLR_CONTENTS}██╔══██╗██╔══██╗${CLR_BORDER}  : :${CLR_RESET}"
        "${CLR_BORDER}: :  ${CLR_CONTENTS}██████╔╝██████╔╝${CLR_BORDER}  : :${CLR_RESET}"
        "${CLR_BORDER}: :  ${CLR_CONTENTS}██╔══██╗██╔══██╗${CLR_BORDER}  : :${CLR_RESET}"
        "${CLR_BORDER}: :  ${CLR_CONTENTS}██║  ██║██║  ██║${CLR_BORDER}  : :${CLR_RESET}"
        "${CLR_BORDER}: :  ${CLR_CONTENTS}╚═╝  ╚═╝╚═╝  ╚═╝${CLR_BORDER}  : :${CLR_RESET}"
        "${CLR_BORDER}: :${CLR_RESET}                    ${CLR_BORDER}: :${CLR_RESET}"
        "${CLR_BORDER}'·:....................:·'${CLR_RESET}"
    )
    oneline=$(
        IFS=$'\n'
        echo "${ART[*]}"
    )
    echo "$oneline" | fastfetch --file-raw -
}
