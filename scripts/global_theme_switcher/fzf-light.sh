# Catppuccin Latte, adapted from https://github.com/catppuccin/fzf
# Inherit the terminal background; use Mauve for matches and selected rows.
# Read by .config/zsh/theme.zsh after sourcing this file.
# shellcheck disable=SC2034
fzf_color_opts="\
--color=bg+:#8839EF,spinner:#DC8A78,hl:#8839EF \
--color=fg:#4C4F69,header:#D20F39,info:#8839EF,pointer:#DC8A78 \
--color=marker:#7287FD,fg+:#FFFFFF,prompt:#8839EF,hl+:#FFFFFF:underline \
--color=selected-bg:#8839EF,selected-fg:#FFFFFF,selected-hl:#FFFFFF:underline \
--color=border:#9CA0B0,label:#4C4F69"
