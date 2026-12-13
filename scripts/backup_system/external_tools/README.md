# Back up or restore installed tools

From Zsh, run `backup external_tools` to preview capture or `restore external_tools` to preview the saved inputs. After reviewing the preview, add `--apply`. You can also run `./backup.sh` and `./restore.sh` from this directory with the same flags.

```text
Capture: installed tools -> package manifests + untracked report
Restore: Brewfile -> needed post-install hooks -> language packages
Manual:  Miscfile (not installed by the script)
```

On macOS, backup also captures portable Rex preferences to [`.config/rex/preferences.json`](../../../.config/rex/preferences.json), not `backups/`. It leaves the snapshot alone if Rex has no saved preferences. External-tools restore does not install Rex or apply its settings; follow the [standalone Rex setup](../../../.config/rex/README.md#sync-rex-settings) instead.

- **Before restore:** install gum, ensure registry access, and sign into the Mac App Store for `mas` entries. Activate the intended fnm Node version and make pnpm available; [Mac setup](../../../docs/setup-new-mac.md) does this before package restore. Other managers are needed only for nonempty manifests.
- **After capture:** review the [manifests and untracked report](backups/) before publishing. A failed inventory retains its previous file and reports failure. An empty manifest is valid. Keep [the manual list](backups/Miscfile) curated.
- **Restore boundaries:** Homebrew and needed hooks run before the language-manager preflight. A failure there can leave earlier installs in place. Manifests usually save names, not exact versions; restore doesn't remove extra tools or restore licenses and accounts.

## Obsidian on a new Mac

`restore external_tools --apply` installs the Obsidian cask, then enables the official `obsidian` CLI for your macOS account. It uses Homebrew’s `bin` directory and merges only the `cli` setting into local app preferences. It does not copy vault paths or register a vault. If Obsidian is running and the setting needs to change, quit it and rerun restore. Once the vault has synced, open it in Obsidian and run `obsidian help`. If you are moving just the vault without restoring dotfiles, enable **Settings → General → Command line interface** on the new Mac.

The separate retrieval setup installs `obsidian-knowledge-cli` globally from the [npm manifest](backups/NPMfile). On this Mac it uses Homebrew's Node/npm prefix, matching the backup inventory. Run `obsidian-note-search --setup-model` once to fetch the pinned local encoder. Then run `obsidian-knowledge-graph index` from the vault root. No vault data, credentials, model weights, or indexes are stored here. For a targeted install, run `sh local-npm/obsidian-knowledge-cli/install.sh` from this directory.

## Maintainer notes

[`restore.sh`](restore.sh) owns hook order and manager checks. An unscoped npm manifest entry with a matching `local-npm/<name>/install.sh` is restored by that repository-owned installer instead of the npm registry. Inventory still records the installed package name. The Obsidian installer packs a pinned upstream checkout with the local offline and link-handling patch; it does not install an MCP server. Keep [hooks](post_install/) idempotent and out of shell startup files; Worktrunk checks its Zsh integration rather than appending startup code. Use the same npm prefix and Node version for capture and restore. Go inventory uses build metadata rather than guessing package names from binaries.
