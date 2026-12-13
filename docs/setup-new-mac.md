# Set up a new Mac

Work as the macOS login user, not root. Clone the repo to `~/dotfiles`. For a private SSH clone, set up GitHub access and finish Apple's Command Line Tools installer (`xcode-select --install`) first. If the checkout is already present, setup can request the tools and tell you when to retry.

## Preview and run

```sh
cd ~/dotfiles
./scripts/system_setup/setup_new_mac.sh
```

![Three phases: bootstrap tools and packages, deploy configs and plugins, then restore macOS preferences.](setup-new-mac.png)

Run all three phases in order with:

```sh
./scripts/system_setup/setup_new_mac.sh --apply
```

Or run one phase at a time from `~/dotfiles`. Open Ghostty after bootstrap if you want to use it for the rest. Omit `--apply` to preview a phase.

| Phase | Command | Result |
|---|---|---|
| Bootstrap | `./scripts/system_setup/setup_new_mac.sh --phase bootstrap --apply` | Homebrew, Ghostty, GNU tools, Node 24 and pnpm via fnm, then saved packages and their hooks |
| Configure | `./scripts/system_setup/setup_new_mac.sh --phase configure --apply` | Check Pi compatibility, Stow files, install plugins, build Neovim, and deploy Pi |
| Preferences | `./scripts/system_setup/setup_new_mac.sh --phase preferences --apply` | Save rollback inputs, apply curated defaults, and merge saved preferences |

## Finish manually

- Install Rex separately while it is in closed beta, then [apply the saved Rex preferences](../.config/rex/README.md#sync-rex-settings).
- Start a new interactive Zsh after setup; see [Zsh startup](../.config/zsh/README.md) if it reports a missing tool or pin.
- Sign into the Mac App Store before restoring `mas` apps. Pi setup can open browser sign-in for OpenAI Codex and checks OpenCode Zen/Go; follow [Pi sign-in](../.pi/agent/README.md#install-and-sign-in). Accounts, API keys, and other credentials are not restored from Git.
- Check the [manual install list](../scripts/backup_system/external_tools/backups/Miscfile) and [optional theme imports](../scripts/global_theme_switcher/desktop/README.md). No phase reboots the Mac. Log out or restart manually if a setting requires it.

## Recover or rerun

| Problem | Next step |
|---|---|
| Command Line Tools installer opened | Finish installation, then rerun bootstrap. |
| Stow reports a conflict | Back up or move the conflicting file, then rerun configure. Don't use `stow --adopt` to bypass the check. |
| A phase failed midway | Fix the reported dependency or approval, then rerun that phase. Completed writes aren't rolled back. |
| A single app needs repair | Use [maintenance commands](../scripts/system_setup/README.md), not a full reinstall. |

Capture [macOS preferences and Finder favorites](../scripts/backup_system/mac_system/README.md) on the source Mac before moving. [Backblaze recovery](../scripts/backup_system/programming_data/README.md) is separate and never runs here. There is no one-shot uninstall or machine rollback.

Glow displays the guide text but not the diagram in Yazi. To view the image itself on macOS, run `open docs/setup-new-mac.png` from the repo root.
