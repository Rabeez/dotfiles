# Terminal multiplexers

[Contents](../README.md) · [Project management](project-management.md) · [Keyboard shortcuts](keyboard.md)

**Rex is my primary terminal and multiplexer. Ghostty with tmux is my backup.** The core project and pane keys are intentionally the same. When I switch setups, I can open a project, find a running agent, or move between splits without learning a different keymap. The sessions and saved project lists are separate.

![Two ways to open a project: Rex's native picker or tmux with Sesh in Ghostty](assets/diagrams/project-routes.png)

## Same keys in both

For a prefix sequence, press `Ctrl+A`, release it, then press the next key.

| Shortcut | What it does |
| --- | --- |
| `Ctrl+A`, then `f` | Open a project or return to one already running. |
| `Ctrl+A`, then `w` | Switch to another running terminal workspace. |
| `Ctrl+A`, then `a` | Find and switch to an agent. |
| `Ctrl+A`, then `n` or `g` | Start a new project workspace, or clone a repo into Probe. |
| `Cmd+L` or `Ctrl+A`, then `Shift+L` | Return to the last workspace. Ghostty translates `Cmd+L` for tmux. |
| `Ctrl+A`, then `h` or `v` | Split right or down. |
| `Ctrl+A`, then `c` or `x` | Open a tab (tmux window), or close the focused pane. |
| `Ctrl+h/j/k/l` | Move left, down, up, or right. When Neovim has focus, it can move between editor splits first. |
| `Ctrl+A`, then `Shift+T` | Toggle the shared light/dark appearance. |

A terminal workspace here is a session, not an OmniWM desktop workspace. For keys that overlap with the shell or editor, see [keyboard ownership](keyboard.md).

## Where the setups differ

**Rex only:** `Cmd+Shift+P` opens Rex's native command palette. `Ctrl+A`, then `b` toggles its session sidebar. Rex uses native actions for the shared pickers, reads its own [saved projects](../.config/rex/saved-projects.lua), and can reopen a persisted Pi conversation without sending a prompt. Saved projects can run a startup command on creation, not when switching back to an existing session.

![Rex Command Palette showing session, tab, directory, and window actions](assets/terminal/rex-palette.png)

**tmux only:** From Ghostty, `tt` starts or attaches to tmux. The local project picker uses [Sesh](../.config/sesh/sesh.toml) for sessions, saved projects, and zoxide directories. The local agent picker reads tmux-scout state. `Ctrl+A`, then `?` opens a searchable, read-only keybind reference; it is not Rex's action palette. Resurrect and Continuum save and restore tmux state, not Rex sessions.

The [Rex config](../.config/rex/README.md) and [tmux config](../.config/tmux/README.md) explain the design behind each setup.
