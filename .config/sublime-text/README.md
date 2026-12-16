# Use Sublime Text as a fast backup editor

Sublime follows macOS appearance: Catppuccin Latte in light mode, Mocha in dark mode. The [global theme toggle](../../scripts/global_theme_switcher/README.md) already changes macOS appearance, so no Sublime-specific switch or restart is needed. The Adaptive theme blends the title bar into the editor while keeping the macOS window controls, tabs, status bar, and right sidebar. The minimap starts hidden; use **View → Show Minimap** to reveal it for the current session.

[`.neovintageousrc`](.neovintageousrc) matches the everyday Neovim mappings, including Space as leader, `[t`/`]t` for tabs, and the split and editing chords. `Space ff`/`fp`, `Space fg`, `Space lo`/`ls`, and `Space et` use Sublime's file search, Find in Files, document symbols, and sidebar. They don't run Neovim plugins. `Cmd+P` and `Cmd+Shift+P` still open Sublime's file and command pickers.

## Set up or restore

Install Sublime Text, then quit it and run:

```sh
dotbackup restore external_tools --group app_settings --apply
```

Reopen Sublime. If Package Control isn't installed yet, choose **Install Package Control** from the command palette. It uses the restored package list to install missing packages, including Catppuccin and NeoVintageous. No packages, licenses, sessions, or package caches are copied from the old machine.

## Capture changes

Run `dotbackup backup external_tools --group app_settings --apply` and review the changes under [`backups/external_tools/sublime-text`](../../backups/external_tools/sublime-text/). Missing live files don't delete saved copies.
