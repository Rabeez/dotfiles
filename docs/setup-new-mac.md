# Set up a Mac

[Contents](../README.md) · [Back up and restore](backup-and-restore.md) · [Maintain tools](maintenance.md)

Run setup from macOS Terminal as the login user, not root. Use `~/dotfiles` for the checkout. The scripts are for this macOS setup, not a general installer for Linux or Windows.

## Before you start

| Required for | Dependencies |
| --- | --- |
| Clone and bootstrap | macOS, Apple Command Line Tools, Git, network access for the clone and package downloads |
| Base setup | Homebrew, Go, and the base build tools. Step 0 installs these and builds `dotbackup`. Step 1 restores GNU Stow before deployment. |
| Daily workflow | OmniWM and Vicinae for the desktop; Rex or Ghostty, tmux, and Sesh for terminal sessions. Step 1 restores missing entries from the [Brewfile](../backups/external_tools/Brewfile). |
| Developer tools | Neovim builds with CMake, Ninja, Make, and gettext. Node/npm is used for Pi and local extensions. The setup scripts and package manifests are the install sources. |
| Optional recovery | App Store sign-in for `mas` apps; matching credentials and rclone/B2 configuration only for remote project or bookmark recovery. |

If Command Line Tools are missing, run `xcode-select --install` and finish Apple's installer. Then clone:

```sh
git clone https://github.com/Rabeez/dotfiles.git ~/dotfiles
```

For a private checkout, authenticate to GitHub first. If the checkout is already present, skip cloning.

## Capture on the old Mac

Skip this section for a fresh setup without migration. On the old Mac, run:

```sh
dotbackup backup external_tools
dotbackup backup mac_system
```

Review the plans. Quit apps that save settings on exit, then rerun the relevant commands with `--apply`. Review what was captured before carrying it to the new checkout. Use the separate [remote recovery guides](backup-and-restore.md#programming-and-browser) if moving more than dotfiles and portable settings.

## Run the three steps

![Setup proceeds from Step 0 Globals to Step 1 Configure, then local or optional remote recovery](assets/diagrams/setup-new-mac.png)

Run the steps in order from `~/dotfiles`. Each launcher previews when called without `--apply`; Steps 1 and 2 need the CLI installed by Step 0.

```sh
cd ~/dotfiles
./scripts/system_setup/step0-globals.sh --apply
./scripts/system_setup/step1-configure.sh --apply
```

1. **Globals:** Check Apple Command Line Tools, install Homebrew and the base tools, then build, check, and install `dotbackup` and its Zsh completion.
2. **Configure:** Restore Homebrew and [prepare the programming toolchains](../dotbackup/docs/external-tools.md#prepare-programming-toolchains) before restoring language packages. Restore eligible app settings, simulate Stow, deploy the dotfiles, then configure Neovim, plugins, and Pi. A runtime failure blocks dependent package groups and Pi but leaves independent steps available. Stow links files; it does not install apps or bring back their live state.

For local-only recovery, preview `dotbackup restore mac_system` and add `--apply` after review. For **Step 2 Recovery** with remote staging, use:

```sh
./scripts/system_setup/step2-recovery.sh --apply
```

Step 2 saves rollback inputs and applies eligible macOS preferences. It restores browser settings to an initialized and closed Helium Default profile, checks the extension inventory, and offers Programming and bookmark staging as separate, confirmed transfers. The staging steps do not replace your project files or bookmarks. Follow the [remote recovery prerequisites](backup-and-restore.md#programming-and-browser) first. Declining or failing a remote transfer can leave Step 2 incomplete even if local settings were applied.

## Check the restore result

Use the setup report and its targeted retry commands for any failed checkpoint. Step 1 restores app settings, default handlers, Sublime Package Control, and the local Obsidian retrieval CLI. It also restores [ThirdParty local builds](../dotbackup/docs/external-tools.md#recover-thirdparty-local-builds) after Homebrew and dotfile deployment. The [desktop patch installer](../scripts/system_setup/install_patched_apps.sh) builds Pane and Vicinae. [Helium](../dotbackup/docs/browser.md) must have been opened once before Step 2; quit it before restoring settings. Step 2 applies the native macOS snapshot. Dock pins, login items, and desktop sessions are not recovery targets.

macOS may request fresh permission or browser-handler consent on the replacement machine. Account sign-in is separate from settings restore. The [recovery report](../dotbackup/docs/recovery-blockers.md) lists settings and install paths that still lack automatic recovery; do not count them as complete.

## Secrets and keys

Git holds configuration, not credentials. Sign back into Pi providers through their supported login flows and let each tool manage its own credential store. For credentials you manage yourself, use macOS Keychain or a password manager. Supply an API key to the process that needs it, not to a tracked shell startup file, example, or saved command.

Keep SSH private keys and rclone credentials outside this checkout and its backup snapshots. Use the SSH agent for Git and register only the public key with the service. For optional remote recovery, use separate, narrowly scoped credentials and follow the [Programming](../dotbackup/docs/programming.md) or [bookmark](../dotbackup/docs/bookmarks.md) guide. Do not copy a full browser profile, keychain, or auth directory into Git. If a secret is exposed, revoke and replace it; deleting it in a later commit is not enough.

## Recover or rerun

| Problem | Next step |
| --- | --- |
| Command Line Tools installer opened | Finish the installation, then rerun Step 0. |
| Stow reports a conflict | Back up or move the conflicting file, then retry Step 1. Do not use `stow --adopt` to bypass the check. |
| A phase failed midway | Fix the reported prerequisite and rerun that phase or use the reported retry command. Completed writes are not rolled back. |
| One app needs repair | Use [standalone app settings recovery](backup-and-restore.md#packages-app-settings-and-macos) instead of reinstalling the whole setup. |

Accounts, credentials, and app permissions are not restored from Git. There is no one-shot uninstall or whole-machine rollback. Before adapting the setup, read the [repo maintenance rules](../AGENTS.md).
