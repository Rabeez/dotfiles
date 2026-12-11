# Rex uses OSC 7 directory reports when opening tabs and splitting panes.
# Completion alone does not provide shell integration. Report at each prompt
# and after cd; percent-encode paths so spaces, Unicode and controls are safe.
dotfiles_rex_osc7() {
    [[ -n "$REX_BLOCK" ]] || return 0
    autoload -Uz add-zsh-hook
    _rex_report_pwd() {
        emulate -L zsh
        local LC_ALL=C
        local dir="$PWD" encoded="" char hex
        local -i i
        for ((i = 1; i <= ${#dir}; i++)); do
            char="${dir[i]}"
            case "$char" in
            [a-zA-Z0-9/._~-]) encoded+="$char" ;;
            *)
                printf -v hex '%%%02X' "'$char"
                encoded+="$hex"
                ;;
            esac
        done
        printf '\e]7;file://%s%s\e\\' "$HOST" "$encoded"
    }
    add-zsh-hook chpwd _rex_report_pwd
    add-zsh-hook precmd _rex_report_pwd
    _rex_report_pwd
}

# Start tmux properly
function tt() {
    if command -v tmux &>/dev/null && command -v sesh &>/dev/null && [ -z "$TMUX" ]; then
        TMUX_DEFAULT_SESSION="main"
        # Check if the session already exists
        if tmux has-session -t "$TMUX_DEFAULT_SESSION" 2>/dev/null; then
            # Attach to existing session
            tmux attach-session -t "$TMUX_DEFAULT_SESSION"
        else
            # Allow continuum to restore main before creating a replacement.
            local waited=0 max="${TT_RESTORE_WAIT:-60}"
            while [ "$waited" -lt "$max" ]; do
                tmux has-session -t "$TMUX_DEFAULT_SESSION" 2>/dev/null && break
                [ -n "$(tmux show-option -gqv @resurrect-restore-complete 2>/dev/null)" ] && break
                sleep 0.1
                waited=$((waited + 1))
            done
            if tmux has-session -t "$TMUX_DEFAULT_SESSION" 2>/dev/null; then
                tmux attach-session -t "$TMUX_DEFAULT_SESSION"
            else
                sesh connect "$TMUX_DEFAULT_SESSION" || tmux new-session -s "$TMUX_DEFAULT_SESSION"
            fi
        fi
    fi
}
