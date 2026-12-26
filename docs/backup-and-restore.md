# Back up and restore

[Contents](../README.md) · [Set up a Mac](setup-new-mac.md) · [Maintain tools](maintenance.md)

`dotbackup` saves package inventories and selected settings alongside the dotfiles. It also handles optional Programming and bookmark transfers. It is not a whole-machine backup. Credentials, signed-in profiles, permissions, and arbitrary app data are not restored from Git.

## Preview, then apply

Run Step 0 of [Mac setup](setup-new-mac.md#run-the-three-steps) to install the CLI and its Zsh completion. For a standalone build, install the Go version in [`go.mod`](../dotbackup/go.mod), then run `make install` from `~/dotfiles/dotbackup`. That command installs a link to the checkout build and refuses to overwrite an existing entry. Set `BINDIR="$HOME/.local/bin"` if `/usr/local/bin` is not writable and add that directory to `PATH`.

```sh
dotbackup doctor
dotbackup backup external_tools
dotbackup backup mac_system
```

Commands without `--apply` preview locally. `--online` makes remote requests for a comparison without transferring the backup. `--apply` enables writes, and remote transfers require confirmation in an interactive terminal. Use `--json` for a versioned report or `--repo` to select a checkout other than `~/dotfiles`. In the deployed Zsh, `backup` and `restore` are shorthands for `dotbackup backup` and `dotbackup restore`.

## Packages, app settings, and macOS

| Need | Preview |
| --- | --- |
| Capture package manifests and portable app settings | `dotbackup backup external_tools` |
| Install missing Homebrew packages without requesting upgrades | `dotbackup restore external_tools --group homebrew` |
| Restore only portable app settings | `dotbackup restore external_tools --group app_settings` |
| Rebuild local Neovim and Yazi | `dotbackup restore external_tools --group thirdparty` |
| Capture or restore macOS preferences | `dotbackup backup mac_system` or `dotbackup restore mac_system` |

After checking the plan, repeat the relevant command with `--apply`. Review files under `backups/` before committing a capture. For apps whose preferences are saved on quit, quit the app before capture. For restore, install and quit the affected apps first. The settings group covers selected data such as Rex preferences and Obsidian plugin preferences, not full profiles. See [what each package and settings group restores](../dotbackup/docs/external-tools.md) and the [remaining recovery gaps](../dotbackup/docs/recovery-blockers.md).

macOS restore saves same-machine rollback inputs first and reports the directory under `~/.local/state/dotfiles/mac-restore/`. Keep those files private. They are recovery inputs, not an automatic undo or a backup for a different Mac. Only [allowlisted macOS preferences](../backups/README.md) are applied.

Display timeout, screen-saver idle time, Control Center choices, Finder preferences, keyboard/trackpad settings, Preview, and Safari preferences are part of `mac_system`. Finder favorites are a private archive; keep it in a protected backup alongside Git and restore only to the same home path and macOS major version. If display timeout differs, authorize the administrator operation with `sudo -v` before applying as your normal user. Sound, updates, general power profiles, and Spotlight are out of scope.

## Programming and browser

Remote recovery is optional. Configure the dedicated rclone/B2 access described in the corresponding guide before attempting an online preview. Keep the credentials and destinations out of Git.

| Target | Safe first step | What apply does |
| --- | --- | --- |
| Programming | `dotbackup restore programming_data --online` | Downloads and verifies a separate review copy. It never merges it into `~/Programming`. An `INCOMPLETE` marker means not to use the copy yet. |
| Browser | `dotbackup restore browser --only extensions,settings` for local settings, or `dotbackup restore browser --only bookmarks --online` for the published copy | Settings and extension exports live in Git; bookmark versions stay encrypted in Backblaze. Choose components with `--only`. |

![Programming restore downloads to an isolated staging directory and verifies it before review](assets/diagrams/programming-restore.png)

To transfer after preview, use `--apply` instead of `--online` and confirm in the terminal. Programming backup keeps remote-only files. For bookmark publishing, leave the source browser open, allow recent edits to settle, and avoid edits while publishing. Choose the browser/profile in the picker or pass `--browser helium/Default` if that is the desired profile. Bookmark restore can either replace a selected, closed Helium profile with rollback or stage XBEL and HTML for review.

Follow the [Programming guide](../dotbackup/docs/programming.md) for access setup, verification, and partial recovery, or the [browser guide](../dotbackup/docs/browser.md) for selective backup and restore.
