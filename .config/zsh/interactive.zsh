dotfiles_completion() {
    zstyle ':completion:*' rehash true
    zstyle ':completion:*' use-cache on
    zstyle ':completion:*' cache-path ~/.zsh/cache
    zstyle ':completion:*' menu select
    local dotbackup_completions="$HOME/.local/share/zsh/site-functions"
    [[ ! -d "$dotbackup_completions" ]] || fpath=("$dotbackup_completions" "${fpath[@]}")
    autoload -Uz compinit
    compinit -C
    if (( $+commands[dotbackup] )); then
        if [[ -r "$dotbackup_completions/_dotbackup" ]]; then
            autoload -Uz _dotbackup
        fi
        compdef _dotfiles_dotbackup_complete dotbackup
        compdef _dotfiles_backup_complete backup restore
    fi
}

_dotfiles_dotbackup_complete() {
    # A Makefile install only links the binary. Load its completion on first use.
    if (( ! $+functions[_dotbackup] )); then
        local completion_script
        completion_script=$(command dotbackup completion zsh) || return 1
        eval "$completion_script" || return 1
    fi
    _dotbackup "$@"
}

_dotfiles_backup_complete() {
    local operation="${words[1]:t}"
    local -a words=(dotbackup "$operation" "${(@)words[2,-1]}")
    local -i CURRENT=$(( CURRENT + 1 ))
    _dotfiles_dotbackup_complete "$@"
}

dotfiles_vi_settings() {
    ZVM_VI_YANK_CLIP=1
    ZVM_VI_PUT_CLIP=1
    ZVM_INIT_MODE=sourcing
}

dotfiles_fzf_settings() {
    # Use ;; as the trigger sequence instead of the default **
    export FZF_COMPLETION_TRIGGER=';;'
    # Preview file content using bat (https://github.com/sharkdp/bat)
    export FZF_CTRL_T_OPTS="
--walker-skip .git,node_modules,target
--preview 'bat -n --color=always {}'
--bind 'ctrl-/:change-preview-window(down|hidden|)' --border"
    # CTRL-Y to copy the command into clipboard using pbcopy
    export FZF_CTRL_R_OPTS="
--bind 'ctrl-y:execute-silent(echo -n {2..} | pbcopy)+abort'
--color header:italic
--header 'Press CTRL-Y to copy command into clipboard' --border --reverse"
    # Print tree structure in the preview window
    export FZF_ALT_C_OPTS="
--walker-skip .git,node_modules,target
--preview 'tree -C {}' --border"
}

# Resolve entry points without sourcing upstream code in function scope.
dotfiles_plugin_paths() {
    local root="${XDG_DATA_HOME:-$HOME/.local/share}/zsh/plugins"
    local name url pin entry
    typeset -gA dotfiles_zsh_plugin
    while IFS=$'\t' read -r name url pin entry; do
        [[ -z "$name" || "$name" == \#* ]] && continue
        dotfiles_zsh_plugin[$name]="$root/$name/$entry"
    done < "$XDG_CONFIG_HOME/zsh/plugins.tsv"
}
