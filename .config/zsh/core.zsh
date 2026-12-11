dotfiles_shell_env() {
    # rather than "~/Library/Application\ Support/"
    export XDG_CONFIG_HOME="$HOME/.config"

    # eza v0.23 needs this explicitly for the agent-manifest filename icons.
    export EZA_CONFIG_DIR="$XDG_CONFIG_HOME/eza"
}

dotfiles_user_paths() {
    # Keep first occurrence when inheriting PATH from tmux or a parent shell.
    typeset -gU PATH path FPATH fpath
    path=(/usr/local/bin "${path[@]}")
}

dotfiles_utility_paths() {
    # Drop the old entry inherited from existing terminals or multiplexers.
    path=("${(@)path:#$HOME/dotfiles/scripts}")
    path=("${(@)path:#$HOME/dotfiles/scripts/}")
    # Expose only public utilities from dotfiles; keep other user-installed commands.
    export PATH="$HOME/dotfiles/scripts/utilities:$HOME/.local/bin:$PATH"
    export PATH="$HOME/.npm-global/bin:$PATH"
}

dotfiles_history() {
    # Longer shell history
    export HISTFILE="$HOME/.zsh_history"
    export HISTSIZE=1000000000
    export SAVEHIST=1000000000
    setopt EXTENDED_HISTORY
}

dotfiles_flow_control() {
    # Disable terminal flow control (XON/XOFF).
    # By default ctrl+s freezes terminal output and ctrl+q resumes it, which is a
    # relic almost nobody wants. Disabling it frees Ctrl-S for Rex and prevents
    # accidental freezes in plain shells and under tmux.
    # ZLE otherwise re-enables flow control while editing, undoing stty -ixon.
    # A paused PTY can leave an embedded shell stuck before its first prompt.
    setopt noflowcontrol
    [[ $- == *i* ]] && stty -ixon 2>/dev/null
}
