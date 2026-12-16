# Work in Rex or tmux

Install Rex manually while it is in closed beta. Open the Rex command palette and choose:

| Action | Use it to… |
|---|---|
| **Open Project** (`Ctrl+A`, then `F`) | Pick a saved project or a zoxide directory. If it’s already open, switch to a matching session or create a new one. Press `Esc` to cancel. |
| **Switch Workspace** (`Ctrl+A`, then `W`) | Jump to an existing session. |
| **Switch Agent** | Jump to an active agent pane. |
| **Global Theme Toggle** | Run the [shared theme switcher](../../scripts/global_theme_switcher/README.md). |

```text
Saved projects + zoxide -> Open Project -> Rex workspace
Zsh working directory -- OSC 7 ---------> Rex pane
Pi session ID -------- resume hook -----> Rex resume action
```

Rex resumes persisted Pi sessions by ID; the [resume hook](../../.pi/agent/extensions/rex-resume.ts) doesn't send prompts or commands. If an action is missing, check which Rex config is loaded before changing a binding. Without Rex, use Ghostty and the `tt` Zsh function for tmux; see [tmux.conf](../tmux/tmux.conf) for bindings.

## Save a project

Edit [saved-projects.lua](saved-projects.lua) and reload Rex’s config. The manifest was ported from [my Sesh config](../sesh/sesh.toml), which still owns the tmux entries; Rex doesn’t read it at runtime. Each entry has a `name`, a `path` (absolute or starting with `~/`), and an optional `startup_command`. Entries whose directories are missing are hidden.

When you create a session from a saved entry, Rex uses its name and runs the startup command in interactive login Zsh from the project directory. When the command exits, you get a shell prompt. Switching to an existing session doesn’t re-run the command. Plain zoxide directories start a shell without a startup command.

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

- [init.lua](init.lua) owns Rex bindings; [workspaces.lua](workspaces.lua) owns project actions. Match shared terminal chords and [Neovim pane navigation](../nvim/lua/plugins/multiplexer.lua) with tmux.
- [terminal.zsh](../zsh/terminal.zsh) owns OSC 7 and `tt`. Keep [Zsh startup order and per-pane environment](../zsh/README.md#where-to-make-changes) intact, including Ctrl-S and fzf bindings.
- AeroSpace is optional: [Leader Key](../leader_key/config.json) can launch tools directly, and [SketchyBar](../sketchybar/README.md) must work without workspace events.
