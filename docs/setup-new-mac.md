# Set up a new Mac

Work as the macOS login user, not root. Clone the repo to `~/dotfiles`. For a private SSH clone, set up GitHub access and finish Apple's Command Line Tools installer (`xcode-select --install`) first. If the checkout is already present, setup can request the tools and tell you when to retry.

## Capture on the old Mac

If you're migrating, preview both [backup targets](../dotbackup/README.md) from Zsh on the old Mac:

```sh
dotbackup backup external_tools
dotbackup backup mac_system
```

Review the previews, quit apps that need to flush their preferences (such as Helium), then run the same commands with `--apply`. Review the package changes, portable app settings, and macOS snapshots before carrying them to the new checkout. The [App settings section](../dotbackup/docs/external-tools.md) covers selected settings stored outside dotfiles, not whole app profiles.

## Run the three steps

![Setup proceeds from Step 0 Globals to Step 1 Configure to Step 2 Recovery](setup-new-mac.png)

From macOS Terminal, run each step from `~/dotfiles`. Without `--apply`, the scripts print a plan. Steps 1 and 2 require the installed CLI.

```sh
cd ~/dotfiles
./scripts/system_setup/step0-globals.sh --apply
./scripts/system_setup/step1-configure.sh --apply
./scripts/system_setup/step2-recovery.sh --apply
```

1. **Globals:** Check Apple Command Line Tools, install Homebrew and the base tools, then build, check, and install `dotbackup` and its Zsh completion.
2. **Configure:** Restore package groups and eligible settings, then deploy dotfiles and configure Neovim, shell plugins, and Pi. Homebrew failures don't suppress independent package groups and settings checks.
3. **Recovery:** Save macOS rollback inputs, apply eligible preferences, and offer Programming and bookmark recovery. Confirm each remote transfer separately. Neither writes into live data.

Step 2 summarizes the saved results from all steps. An incomplete run exits nonzero and prints retry commands. For local-only setup, decline the transfers or run `dotbackup restore mac_system --apply` separately.

## Finish manually

- Install Rex separately while it is in closed beta, then [apply the saved Rex preferences](../.config/rex/README.md#sync-rex-settings).
- After setup restores Sublime Text’s package list, [enable Package Control](../.config/sublime-text/README.md#set-up-or-restore) if it isn’t installed.
- For automatic Catppuccin in Helium, [reinstall Auto Switch and the two themes in order](../scripts/global_theme_switcher/desktop/README.md#helium) after saved app settings are applied.
- Start a new interactive Zsh after setup; see [Zsh startup](../.config/zsh/README.md) if it reports a missing tool or pin.
- Sign into the Mac App Store before restoring `mas` apps. Pi setup can open browser sign-in for OpenAI Codex and checks OpenCode Zen/Go; follow [Pi sign-in](../.pi/agent/README.md#install-and-sign-in). Accounts, API keys, and other credentials are not restored from Git.
- Check the [manual install list](../backups/external_tools/Miscfile) and [optional theme imports](../scripts/global_theme_switcher/desktop/README.md). No phase reboots the Mac. Log out or restart manually if a setting requires it.

## Recover or rerun

| Problem | Next step |
|---|---|
| Command Line Tools installer opened | Finish installation, then rerun Step 0. |
| Stow reports a conflict | Back up or move the conflicting file, then retry Step 1. Don't use `stow --adopt` to bypass the check. |
| A phase failed midway | Fix the reported dependency or approval, then rerun that phase. Completed writes aren't rolled back. |
| A single app needs repair | Use [standalone app settings recovery](../dotbackup/docs/external-tools.md), not a full reinstall. |

For remote prerequisites, see the [Programming](../dotbackup/docs/programming.md) and [bookmark](../dotbackup/docs/bookmarks.md) guides. Credentials are not restored from Git. There is no one-shot uninstall or whole-machine rollback.
