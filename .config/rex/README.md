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

## Sync Rex settings

Rex writes Settings changes to macOS preferences, not `init.lua`. [preferences.json](preferences.json) is the portable snapshot, including custom themes, transparency, blur, and Developer Mode. Python 3 is required; no packages are needed.

After editing settings in Rex, run `backup external_tools` to preview and `backup external_tools --apply` to refresh the snapshot along with the tool inventories. To capture only Rex, run `python3 .config/rex/preferences.py capture --apply` from `~/dotfiles`.

On another Mac, install Rex and deploy the dotfiles as usual. Preview the settings install:

```sh
cd ~/dotfiles
./scripts/system_setup/setup_rex.sh
```

Quit Rex, then run `./scripts/system_setup/setup_rex.sh --apply` from another terminal in `~/dotfiles` and reopen Rex. The installer merges the saved keys without replacing session history, window positions, connection state, or machine-local permissions. It does not reset keys absent from the snapshot. Keep shared shortcuts in `init.lua`. Running **Apply Ghostty Visual Settings** afterward can override overlapping preferences.

## Maintainer notes

- [init.lua](init.lua) owns Rex bindings; [workspaces.lua](workspaces.lua) owns project actions. Match shared terminal chords and [Neovim pane navigation](../nvim/lua/plugins/multiplexer.lua) with tmux. [Sesh](../sesh/sesh.toml) owns named sessions.
- [terminal.zsh](../zsh/terminal.zsh) owns OSC 7 and `tt`. Keep [Zsh startup order and per-pane environment](../zsh/README.md#where-to-make-changes) intact, including Ctrl-S and fzf bindings.
- AeroSpace is optional: [Leader Key](../leader_key/config.json) can launch tools directly, and [SketchyBar](../sketchybar/README.md) must work without workspace events.
