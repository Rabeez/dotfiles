dotfiles_command_defaults() {
    export MANPAGER="nvim +Man!"

    # bat can overtake `--help` flags
    alias -g -- -h='-h 2>&1 | bat --language=help --style=plain --paging=never'
    alias -g -- --help='--help 2>&1 | bat --language=help --style=plain --paging=never'
    alias bag="batgrep --paging=never --context=0"
    alias bh='bat --language=help --style=plain --paging=always'

    # enable mouse scroll in pager
    export LESS="-R --mouse"

    # Tealdeer (tldr)
    export TEALDEER_CONFIG_DIR="$HOME/.config/tealdeer"
}

dotfiles_aliases() {
    alias sz='exec zsh -i'
    alias ls='eza -l --color=always --icons --header --classify --group-directories-first'
    alias la='eza -al --color=always --icons --header --classify --group-directories-first'
    alias tree="eza --tree --icons -a --group-directories-last -I '.git|node_modules|.pixi|.venv|.ruff_cache|__pycache__'"
    alias cp='cp -i'                                            # confirm before overwriting
    alias df='df -h'                                            # human readable sizes
    alias free='free -m'                                        # sizes in MB
    alias cloc='tokei --hidden --sort code --num-format commas' # fast CLOC implementation with nice defaults
    alias ee="yazi"
    alias gg="lazygit"
    alias g="git"
    alias p="pixi"
    alias codi="codium"
    alias oc="opencode"
    alias cl="claude"
    alias tgpt='tgpt -i -m --preprompt "Be specific and brief. Avoid detailed explanations unless specifically asked."'
    alias tmux_sesh_info='tmux display -p -F "#{session_name}:#{window_index}.#{pane_index}  #{pane_current_command}  #{pane_current_path}"'
    alias glow='command glow --tui -w 200'
    alias glows='command glow --tui -w 150'
}

# Glow still handles Yazi's inline preview and browsing a directory.
mdview() {
    if [ "$#" -ne 1 ]; then
        printf 'Usage: mdview <markdown-file>\n' >&2
        return 2
    fi
    case "$1" in
        *.[mM][dD]|*.[mM][kK][dD]|*.[mM][kK][dD][nN]|*.[mM][dD][oO][wW][nN]|*.[mM][aA][rR][kK][dD][oO][wW][nN]) ;;
        *)
            printf 'mdview: expected a Markdown file: %s\n' "$1" >&2
            return 2
            ;;
    esac
    if [ ! -f "$1" ] || [ ! -r "$1" ]; then
        printf 'mdview: not a readable file: %s\n' "$1" >&2
        return 2
    fi
    NVIM_APPNAME=nvim-mdview command nvim -R -- "$1"
}

# Pi provides directory-aware -c natively; accept OpenCode-style -s too.
pi() {
    local safe_mode=false arg
    if [ "${1-}" = --safe-mode ]; then
        safe_mode=true
        shift
    fi
    if [ "${1-}" = -s ]; then
        shift
        set -- --session "$@"
    fi
    if "$safe_mode"; then
        # Pi still honors explicit extensions with --no-extensions.
        for arg in "$@"; do
            case "$arg" in
                --) break ;;
                -e|--extension)
                    printf 'pi: --safe-mode cannot be combined with %s\n' "$arg" >&2
                    return 2
                    ;;
            esac
        done
        set -- --no-extensions "$@"
    fi
    command pi "$@"
}

# Use y instead of yazi to start, and press q to quit, you'll see the CWD changed.
# Sometimes, you don't want to change, press Q to quit.
function y() {
    local tmp="$(mktemp -t "yazi-cwd.XXXXXX")" cwd
    yazi "$@" --cwd-file="$tmp"
    if cwd="$(command cat -- "$tmp")" && [ -n "$cwd" ] && [ "$cwd" != "$PWD" ]; then
        builtin cd -- "$cwd"
    fi
    rm -f -- "$tmp"
}
