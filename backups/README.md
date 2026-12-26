# Backup inputs

- `external_tools/`: package inventories and portable app settings.
- `mac_system/`: allowlisted macOS preferences.

Browser preferences and reviewed extension exports live in [`browser/`](browser/); see the [browser recovery guide](../dotbackup/docs/browser.md). Review changes before committing a capture. Do not add credentials, browser profiles, app databases, rollback files, or staged downloads. Finder favorites are private, ignored by Git, and only usable with the same home path and macOS major version. Programming files and encrypted bookmark versions live in their separate Backblaze destinations, not in Git.

## Portable GUI settings

```sh
dotbackup backup external_tools --group app_settings --apply
```

To restore, install and quit the apps first, then use `dotbackup restore external_tools --group app_settings --apply`. Rex restores allowlisted plist keys; Sublime Text deploys its tracked user files and restores the captured Package Control package list; Pane restores portable preferences and themes without its vault or notes. The YouTube Music snapshot excludes proxy, playback and account state. Already-tracked files are not copied into these snapshots. The GUI restore deploys Calibre’s tracked presets, templates and plugins and Xcode’s native keymaps and themes, then restores their saved selection. Display timeout and screen-saver idle time are saved separately; other power profile values are not captured.
