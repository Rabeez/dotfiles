# Rex configuration

Rex is the primary terminal and session manager. Projects are named sessions, not disposable sets of splits. Saved entries add a starting point and can run setup when a session is new; returning to an existing session leaves its processes alone. Zsh reports the current directory, and Pi can name a persisted conversation for Rex to resume without sending a prompt.

The sidebar makes sessions visible without mixing them into terminal output. Shared directional bindings match Neovim and tmux; appearance settings such as transparency, blur, and themes are kept in a portable snapshot separate from session and window state.

## Maintainer notes

Match shared chords with [tmux](../tmux/README.md) and [Neovim pane navigation](../nvim/lua/plugins/multiplexer.lua). Keep [Zsh's per-pane environment](../zsh/README.md) intact. The project and pane actions do not depend on OmniWM, and the Rex project list is separate from Sesh.

[Terminal workflow](../../docs/terminal.md#open-a-project-in-rex) · [Observer and settings maintenance](../../docs/maintenance.md#maintain-rex)
