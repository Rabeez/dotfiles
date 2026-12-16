# Backup and restore

From Zsh, preview the target before applying it:

```sh
backup mac_system
restore external_tools
```

Choose one target from the tree below. Add `--apply` only after checking the preview: backup writes snapshots or uploads data; restore installs packages, changes preferences, or downloads a separate copy. Direct entry points live under each target (`./mac_system/backup.sh` from here, for example).

```text
backup / restore
|-- mac_system        macOS defaults and Finder favorites
|-- external_tools    Package manifests, setup hooks, and portable app settings
|-- programming_data  Backblaze copy of ~/Programming
`-- bookmarks         Publish local browser bookmarks or recover a staged B2 version
```

- [New Mac setup](../../docs/setup-new-mac.md) restores [packages and eligible app settings](external_tools/README.md) during Bootstrap, and [macOS preferences](mac_system/README.md) during Preferences. Package manifests install tools; the separate **App settings** section covers selected settings stored outside dotfiles and calls out any manual restores. Previews list planned inputs or actions, not a live diff.
- [Programming data](programming_data/README.md) is always separate. Its preview queries the remote, and `--apply` asks for transfer confirmation. Do not treat any of these as a whole-machine image or a backup of credentials, licenses, or arbitrary app data.

- [Bookmarks](bookmarks/README.md) publishes an encrypted replacement from one chosen local browser profile, with separate Backblaze credentials and receive-only Floccus setup. Restore stages a selected historical version without modifying a browser.

## Verify recovery without touching live data

From the repo root (install `rclone` and `jq` for the Programming cases):

```sh
python3 -m unittest discover -s scripts/tests -p 'test_backup_recovery.py'
```

The suite uses a disposable home, local transfers, and fake package managers and macOS preferences. It checks preserved originals, confirmation, verification and partial restores, manifest failures, and preference rollback inputs. Test real B2 credentials and Finder bookmark compatibility separately before relying on a migration.
