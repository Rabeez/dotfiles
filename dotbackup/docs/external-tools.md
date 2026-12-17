# Restore packages and portable settings

```sh
dotbackup restore external_tools
```

Add `--apply` after reviewing the plan. Use `--group homebrew`, `--group hooks`, or `--group app_settings` to run only that group. Homebrew doesn't request upgrades; language package managers install missing entries. Review [manual apps](../../backups/external_tools/Miscfile). Gatekeeper exceptions apply only to a matching signed build that still passes the configured checks; never disable Gatekeeper globally.

## Move Helium settings to a new Mac

Quit Helium to flush preferences, then capture with `dotbackup backup external_tools --group app_settings --apply`. On the new Mac, install and quit Helium before running `dotbackup restore external_tools --group app_settings --apply`. The restore merges portable keys, reports a private rollback directory, and lists Web Store extensions to install manually. For the exact theme, follow the [Catppuccin install order](../../scripts/global_theme_switcher/desktop/README.md#helium).

Export or import additional extension settings in the extension itself. Only review and save settings-only exports that do not contain credentials or private site data. Never copy a browser profile or extension database wholesale. For bookmarks use [bookmark recovery](bookmarks.md). Browser logins, sessions, default app choices, and machine-bound permissions aren't restored.

## Obsidian on a new Mac

The Homebrew group installs Obsidian; the hooks group enables its official CLI without copying vault settings. Open the synced vault and run `obsidian help`. For the separate local retrieval package, run `sh scripts/integrations/obsidian-knowledge-cli/install.sh` from the repo root, then `obsidian-note-search --setup-model` and `obsidian-knowledge-graph index` from the vault root. Vault data, credentials, models, and indexes aren't captured.

For optional semantic search, install QMD with `npm install -g @tobilu/qmd` (Node 22 or newer). After the live iCloud vault has synced, run `obsidian-semantic-search refresh` to create the private local index and fetch the public embedding model. Search with `obsidian-semantic-search 'your question'`. The wrapper indexes published topics in `knowledge/`, books in `books/`, and searchable root notes. It uses the synced vault’s search exclusions and skips `_workflows/drafts/`; no settings snapshot is needed. Run `obsidian-semantic-search refresh` again after folder moves. `youtube-history-shortlist`, also in `scripts/utilities/`, uses Node alone to read a manually exported Google Takeout `watch-history.json`. History exports and shortlists are not dotbackup inputs.

## Check recovery when adding a tool

1. **Identify the install path.** Check which manifest or manual step installs the tool. On a fresh Mac, distinguish what the installer provides from what the tool needs to behave as intended.
2. **Find where settings live.** Check existing dotfiles, the app's preferences or export feature, and any relevant location outside the repo (such as `~/Library/Preferences` or `~/Library/Application Support`). Check whether `mac_system` already owns the setting. If defaults, Stow, a repeatable setup hook, or an existing recovery path cover it, don't add a snapshot.
3. **Capture only what's missing.** For portable settings that would otherwise be lost, add a narrow allowlist or use the app's settings-only export. Keep credentials, licenses, history, caches, sessions, and machine-local data out of Git. Missing or invalid live data must not erase a good snapshot.
4. **Choose how to restore.** Use the **App settings** phase for a safe, repeatable restore after the app is installed. If restoring needs a separate install, a closed app, or a deliberate merge or overwrite, make that requirement explicit in the preview and guide; keep restore standalone when unattended setup cannot satisfy it. Don't restore the same setting from two places.
5. **Verify both directions.** Check preview is read-only and the apply log separates settings from packages. Use a disposable home or fixtures to test capture, restore, and missing inputs; confirm unrelated settings survive. Link any manual finish step from [New Mac setup](../../docs/setup-new-mac.md#finish-manually).
