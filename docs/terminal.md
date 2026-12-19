# Projects in the terminal

[Contents](../README.md) · [Keyboard shortcuts](keyboard.md) · [Coding agents](agents.md)

Rex is my usual terminal. A Rex session contains tabs and terminal panes. Ghostty with tmux is a separate way to get a similar layout and keymap, not another layer inside Rex. The two routes do not share sessions.

![Two routes to a project: Rex with its own picker, or Ghostty with Zsh, tmux, and Sesh](assets/diagrams/project-routes.png)

## Open a project in Rex

1. Press `Ctrl+A`, then `f` for **Open Project**. Pick a saved project or a directory from zoxide. If the project is already open, choose its session or create a new one.
2. Press `Ctrl+A`, then `h` to split right or `v` to split down. Use `Ctrl+h/j/k/l` to move between panes. In Neovim the same keys can also move between editor splits.
3. Use `Ctrl+A`, then `w` for **Switch Workspace**, `Ctrl+A`, then `a` for **Switch Agent**, or `Cmd+L` for the previous session.

![Rex Command Palette showing session, tab, directory, and window actions](assets/terminal/rex-palette.png)

`Cmd+Shift+P` opens the Rex Command Palette. To change the projects shown by **Open Project**, edit the [Rex saved projects](../.config/rex/saved-projects.lua) and reload its config. Entries name a project and its directory, with an optional `startup_command`. Missing directories are hidden. A new session runs the startup command in interactive login Zsh; switching to an existing session does not rerun it. Plain zoxide directories start a shell without a startup command. See [Rex settings and the last-session observer](maintenance.md#maintain-rex).

## Use Ghostty and tmux instead

Open Ghostty and run `tt` in Zsh. It starts or attaches to tmux; an attached tmux shell is not nested. Use the same `Ctrl+A`, then `f`, `w`, or `a` for the project, workspace, and agent pickers. `Ctrl+A`, then `?` opens the tmux keybind palette. Sesh has its [own saved projects](../.config/sesh/sesh.toml).

Zsh owns command history, vi editing, and fzf completion while the shell prompt has focus. At a running TUI, that program receives keys the terminal and multiplexer did not handle. Zsh also reports directory changes to supported terminals with OSC 7. See [Zsh configuration](../.config/zsh/README.md).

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
