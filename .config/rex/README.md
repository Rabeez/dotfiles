# Work in Rex or tmux

Install Rex from the [Homebrew tools group](../../dotbackup/docs/external-tools.md), or install it separately if the cask is unavailable. See the [terminal workflow](../../docs/terminal.md) for the Rex and tmux paths. Open the Rex command palette and choose:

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

## Switch to the last session

Press `Cmd+L` (or `Ctrl+A`, then `Shift+L`) to toggle between the two most recently selected sessions. Rex project and workspace actions record selections directly. For sidebar clicks and stock Rex navigation that Lua can't see, install the local observer after deploying this config:

```sh
sh ~/.config/rex/install-session-observer.sh
```

Allow the installed `rex-session-observer` in **System Settings → Privacy & Security → Accessibility** and approve its Automation request for Rex. Then switch sessions twice to seed the history. If clicks aren't recorded, check `~/Library/Application Support/local.rex.session-observer/observer.log`. Neither the per-Mac permissions nor the MRU database should be backed up. Without the observer, configured actions and the session invoking `Cmd+L` still update the list, but intermediate native selections aren't recorded.

## Sync Rex settings

Rex writes Settings changes to macOS preferences, not `init.lua`. The [portable plist](../../backups/external_tools/com.superlogical.rex.plist) includes custom themes, transparency, blur, and Developer Mode.

After editing settings in Rex, run `dotbackup backup external_tools --group app_settings --apply`. On another Mac, install Rex and deploy the dotfiles. Quit Rex, then run from another terminal:

```sh
dotbackup restore external_tools --group app_settings --apply
```

Reopen Rex afterward. The installer merges the saved keys without replacing session history, window positions, connection state, or machine-local permissions. It does not reset keys absent from the snapshot. Keep shared shortcuts in `init.lua`. Running **Apply Ghostty Visual Settings** afterward can override overlapping preferences.

## Maintainer notes

- [init.lua](init.lua) owns Rex bindings; [workspaces.lua](workspaces.lua) owns project actions. Match shared terminal chords and [Neovim pane navigation](../nvim/lua/plugins/multiplexer.lua) with tmux.
- [terminal.zsh](../zsh/terminal.zsh) owns OSC 7 and `tt`. Keep [Zsh startup order and per-pane environment](../zsh/README.md#where-to-make-changes) intact, including Ctrl-S and fzf bindings.
- Rex project and pane actions don't depend on OmniWM. See [keyboard ownership](../../docs/keyboard.md) when changing a shortcut shared with tmux, Ghostty, or the desktop.
