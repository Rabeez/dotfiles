# Zsh in these dotfiles

Use the [Mac setup guide](../../docs/setup-new-mac.md) before opening the deployed shell. Startup does not install tools or silently fall back to unpinned plugins. It reports missing startup dependencies immediately; commands used only by aliases can fail later when invoked.

Use `sz` to replace the current shell with a fresh interactive Zsh. After changes to sign-in environment, open a new login shell.

## Repair plugins

Preview from the repo root:

```sh
./scripts/system_setup/setup_zsh_plugins.sh
```

Then install missing pins:

```sh
./scripts/system_setup/setup_zsh_plugins.sh --apply
```

After setup, `setup_zsh_plugins.sh` also works from any directory. [The manifest](plugins.tsv) owns names and revisions. Its checkouts live under `${XDG_DATA_HOME:-$HOME/.local/share}/zsh/plugins`; use the same `XDG_DATA_HOME` during installation and startup. The installer doesn't remove legacy copies or overwrite unmanaged or locally modified plugin checkouts.

## Where to make changes

```text
~/dotfiles/
|-- .zshrc                Interactive startup order
`-- .config/zsh/
    |-- core.zsh          XDG paths, history, flow control
    |-- macos.zsh         Homebrew, completions, macOS integration
    |-- dev.zsh           Language tools and local executable paths
    |-- commands.zsh      Aliases and command defaults
    |-- interactive.zsh   Vi mode, fzf, and plugin paths
    |-- theme.zsh         Colors and prompt refresh
    |-- terminal.zsh      Rex working directory and tmux fallback
    `-- personal.zsh      Personal defaults and secret-loading hooks
```

Keep per-pane environment in the interactive recipe (or `.zshenv` where appropriate), not only `.zprofile`: tmux starts non-login shells. Keep vi-mode initialization before fzf and Starship to avoid key collisions and `zle-keymap-select` recursion. fzf owns Tab and delegates completion to fzf-tab. Keep XON/XOFF off so Ctrl-S reaches Rex; see [terminal integration](../rex/README.md#maintainer-notes).
