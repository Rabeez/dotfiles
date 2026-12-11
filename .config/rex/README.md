# Work in Rex or tmux

Install Rex manually while it is in closed beta. Open the Rex command palette and choose:

| Action | Use it to… |
|---|---|
| **Open Project** | Open a saved project or pick a directory. |
| **Switch Workspace** | Jump to an existing session. |
| **Switch Agent** | Jump to an active agent pane. |
| **Global Theme Toggle** | Run the [shared theme switcher](../../scripts/global_theme_switcher/README.md). |

```text
Named sessions (Sesh) -> project pickers -> Rex workspace
Zsh working directory -- OSC 7 ---------> Rex pane
Pi session ID -------- resume hook -----> Rex resume action
```

Rex resumes persisted Pi sessions by ID; the [resume hook](../../.pi/agent/extensions/rex-resume.ts) doesn't send prompts or commands. If an action is missing, check which Rex config is loaded before changing a binding. Without Rex, use Ghostty and the `tt` Zsh function for tmux; see [tmux.conf](../tmux/tmux.conf) for bindings.

## Maintainer notes

- [init.lua](init.lua) owns Rex bindings; [workspaces.lua](workspaces.lua) owns project actions. Match shared terminal chords and [Neovim pane navigation](../nvim/lua/plugins/multiplexer.lua) with tmux. [Sesh](../sesh/sesh.toml) owns named sessions.
- [terminal.zsh](../zsh/terminal.zsh) owns OSC 7 and `tt`. Keep [Zsh startup order and per-pane environment](../zsh/README.md#where-to-make-changes) intact, including Ctrl-S and fzf bindings.
- AeroSpace is optional: [Leader Key](../leader_key/config.json) can launch tools directly, and [SketchyBar](../sketchybar/README.md) must work without workspace events.
