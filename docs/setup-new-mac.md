# Set up a new Mac

Work as the macOS login user, not root. Clone the repo to `~/dotfiles`. For a private SSH clone, set up GitHub access and finish Apple's Command Line Tools installer (`xcode-select --install`) first. If the checkout is already present, setup can request the tools and tell you when to retry.

## Capture on the old Mac

If you're migrating, preview both [backup targets](../scripts/backup_system/README.md) from Zsh on the old Mac:

```sh
backup external_tools
backup mac_system
```

Review the previews, quit apps that need to flush their preferences (such as Helium), then run the same commands with `--apply`. Review the package changes, portable app settings, and macOS snapshots before carrying them to the new checkout. The [App settings section](../scripts/backup_system/external_tools/README.md#app-settings-from-outside-dotfiles) covers selected settings stored outside dotfiles, not whole app profiles.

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
| Bootstrap | `./scripts/system_setup/setup_new_mac.sh --phase bootstrap --apply` | Homebrew, Ghostty, GNU tools, Node 24 and pnpm via fnm, then saved packages, setup hooks, and eligible app settings |
| Configure | `./scripts/system_setup/setup_new_mac.sh --phase configure --apply` | Check Pi compatibility, Stow files, install plugins, build Neovim, and deploy Pi |
| Preferences | `./scripts/system_setup/setup_new_mac.sh --phase preferences --apply` | Save rollback inputs, apply curated defaults, and merge saved preferences |

After Homebrew installs apps, bootstrap applies the [saved quarantine exceptions](../scripts/backup_system/external_tools/README.md#first-launch-on-macos) only to exact matching builds. It does not change Gatekeeper settings.

## Finish manually

- Install Rex separately while it is in closed beta, then [apply the saved Rex preferences](../.config/rex/README.md#sync-rex-settings).
- Bootstrap installs Sublime Text from Brewfile, but leaves its settings alone. Install its required packages and [restore the saved settings](../.config/sublime-text/README.md#set-up-or-restore) separately.
- For automatic Catppuccin in Helium, [reinstall Auto Switch and the two themes in order](../scripts/global_theme_switcher/desktop/README.md#helium) after saved app settings are applied.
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

Backblaze recovery for [Programming](../scripts/backup_system/programming_data/README.md) and [browser bookmarks](../scripts/backup_system/bookmarks/README.md) is separate and never runs here. There is no one-shot uninstall or machine rollback.

Glow displays the guide text but not the diagram in Yazi. To view the image itself on macOS, run `open docs/setup-new-mac.png` from the repo root.
