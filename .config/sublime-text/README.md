# Use Sublime Text as a fast backup editor

Sublime follows macOS appearance: Catppuccin Latte in light mode, Mocha in dark mode. The [global theme toggle](../../scripts/global_theme_switcher/README.md) already changes macOS appearance, so no Sublime-specific switch or restart is needed. The Adaptive theme blends the title bar into the editor while keeping the macOS window controls, tabs, status bar, and right sidebar. The minimap starts hidden; use **View → Show Minimap** to reveal it for the current session.

[`.neovintageousrc`](.neovintageousrc) matches the everyday Neovim mappings, including Space as leader, `[t`/`]t` for tabs, and the split and editing chords. `Space ff`/`fp`, `Space fg`, `Space lo`/`ls`, and `Space et` use Sublime's file search, Find in Files, document symbols, and sidebar. They don't run Neovim plugins. `Cmd+P` and `Cmd+Shift+P` still open Sublime's file and command pickers.

## Set up or restore

Install Sublime Text and use Package Control to install **Catppuccin color schemes** and **NeoVintageous**. From `~/dotfiles`, preview the files to install:

```sh
python3 .config/sublime-text/sync_settings.py restore
```

Quit Sublime Text, then run:

```sh
python3 .config/sublime-text/sync_settings.py restore --apply
```

Reopen Sublime Text. The restore replaces only the listed files under `~/Library/Application Support/Sublime Text/Packages/User/`. Save a copy of your existing versions first if you have changes to keep. It does not touch sessions, projects, other packages, licenses, or Package Control's state.

## Capture changes

`backup external_tools --apply` refreshes the portable Sublime snapshot alongside Rex's. It skips missing Sublime files rather than deleting the saved copies. To capture only Sublime settings, run `python3 .config/sublime-text/sync_settings.py capture --apply` from `~/dotfiles`. Review the diff before committing.
