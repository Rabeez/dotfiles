# Use Sublime Text as a fast backup editor

Sublime follows macOS appearance: Catppuccin Latte in light mode, Mocha in dark mode. The [global theme toggle](../../scripts/global_theme_switcher/README.md) already changes macOS appearance, so no Sublime-specific switch or restart is needed. The Adaptive theme blends the title bar into the editor while keeping the macOS window controls, tabs, status bar, and right sidebar. The minimap starts hidden; use **View → Show Minimap** to reveal it for the current session.

[`.neovintageousrc`](.neovintageousrc) matches the everyday Neovim mappings, including Space as leader, `[t`/`]t` for tabs, and the split and editing chords. `Space ff`/`fp`, `Space fg`, `Space lo`/`ls`, and `Space et` use Sublime's file search, Find in Files, document symbols, and sidebar. They don't run Neovim plugins. `Cmd+P` and `Cmd+Shift+P` still open Sublime's file and command pickers.

## Set up or restore

Install Sublime Text, then quit it and run:

```sh
dotbackup restore external_tools --group app_settings --apply
```

Restore installs a pinned Package Control bootstrap if needed. When you next open Sublime, Package Control uses the restored package list to install packages such as Catppuccin and NeoVintageous. No installed package caches, licenses, or sessions are copied from the old Mac.

## Capture changes

Edit the checked-in settings, mappings, and helper here. Restore merges the tracked preference keys into the live file. Run `dotbackup backup external_tools --group app_settings --apply` to capture the installed package list; the backup does not duplicate these dotfiles.
