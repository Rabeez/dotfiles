# Backup inputs

- `external_tools/`: package inventories and portable app settings.
- `mac_system/`: allowlisted macOS preferences.

Review changes before committing a capture. Do not add credentials, browser profiles, app databases, rollback files, or staged downloads. Finder favorites are private, ignored by Git, and only usable with the same home path and macOS major version. Programming files and encrypted bookmark versions live in their separate Backblaze destinations, not in Git.

## Portable GUI settings

```sh
dotbackup backup external_tools --group app_settings --apply
```

To restore, install and quit the apps first, then use `dotbackup restore external_tools --group app_settings --apply`. Rex restores allowlisted plist keys; Sublime Text restores user files and the Package Control package list; Pane restores portable preferences and themes without its vault or notes. The YouTube Music snapshot excludes proxy, playback and account state. GUI apps with configs already deployed by Stow do not get a second copy here.
