# Projects in the terminal

[Contents](../README.md) · [Keyboard shortcuts](keyboard.md) · [Coding agents](agents.md)

Rex is my primary terminal and multiplexer. Ghostty with tmux is my backup. Both use the same core keys for opening projects, switching sessions, and moving between panes. See [Terminal multiplexers](multiplexers.md) for the shared keymap, pickers, and differences.

Zsh owns command history, vi editing, and fzf completion at the prompt. In a foreground TUI, the terminal and multiplexer pass through the keys they do not handle. Zsh reports directory changes to supported terminals with OSC 7. See [Zsh configuration](../.config/zsh/README.md).

## Edit and browse files

Open a file with `nvim path/to/file`. In this config, the Neovim leader is `Space`. Use Harpoon for the small set of files you revisit; the [navigation mappings](../.config/nvim/lua/plugins/navigation.lua) own the add, menu, and slot shortcuts. See [build Neovim from source](maintenance.md#build-neovim-from-source) if the editor is not installed.

Open `yazi` in a pane to browse files, or press `Space`, `e`, `e` in Neovim to open it from the editor. Select a Markdown file to read the preview. In Rex it uses mddog to render a themed image; in tmux it uses Piper and Glow for a text preview. Press `+` to expand the preview, or left `Option+p` for macOS Quick Look in a terminal that sends left Option as Alt.

![Two Rex panes with a Neovim buffer on the left and a rendered Yazi Markdown preview on the right](assets/terminal/rex-neovim-yazi.png)

![Yazi in tmux showing the same Markdown file as a text preview](assets/terminal/yazi-tmux.png)

When Yazi is opened from Neovim, a rename or move can notify the project's language server. If it supports file renames, Neovim applies corresponding edits such as updated imports. Review and save those buffers yourself. See [Yazi configuration](../.config/yazi/README.md).

## Other tools

| Task | Configured tools |
| --- | --- |
| Check and stage repository changes | [lazygit](../.config/lazygit/) and [delta](../.config/delta/) |
| Browse GitHub issues and pull requests | [gh-dash](../.config/gh-dash/) |
| Inspect processes and containers | [btop](../.config/btop/) and [lazydocker](../.config/lazydocker/) |
| Read Markdown outside Yazi | `mdd README.md` via [mddog](../.config/mddog/) |

The [Homebrew manifest](../backups/external_tools/Brewfile) is the install inventory, not a list of what's required for this workflow.
