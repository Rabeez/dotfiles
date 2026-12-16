# Back up or restore installed tools

From Zsh, run `backup external_tools` to preview capture or `restore external_tools` to preview the saved inputs. After reviewing the preview, add `--apply`. You can also run `./backup.sh` and `./restore.sh` from this directory with the same flags.

## Package inventory and installs

Backup saves package manifests and an advisory untracked report. Restore installs from Brewfile, runs setup hooks, restores eligible app settings, then installs language packages. `Miscfile` stays manual.

- **Before restore:** install gum, ensure registry access, and sign into the Mac App Store for `mas` entries. Activate the intended fnm Node version and make pnpm available; [Mac setup](../../../docs/setup-new-mac.md) does this before package restore. Other managers are needed only for nonempty manifests.
- **After capture:** review the [manifests and untracked report](backups/) before publishing. A failed inventory retains its previous file and reports failure. An empty manifest is valid. Keep [the manual list](backups/Miscfile) curated.
- **Restore boundaries:** Homebrew and needed hooks run before the language-manager preflight. A failure there can leave earlier installs in place. Manifests usually save names, not exact versions; restore doesn't remove extra tools or restore licenses and accounts.

### First launch on macOS

`backup external_tools --apply` audits app bundles in `/Applications` and `~/Applications`, including manually installed apps. It skips App Store receipts and symlinks and checks the actual installed build without opening it. An existing quarantine attribute alone isn't a reason for an exception: a notarized app can have the attribute and launch normally. Backup doesn't change any apps.

Review [app-quarantine.json](backups/app-quarantine.json) along with the other manifests. It contains relative app paths, bundle IDs, and code-signature hashes for builds rejected by Gatekeeper whose signatures verify and whose only distribution problem is missing notarization. Unsigned, damaged, revoked, and otherwise unclear builds are reported for manual review, not added. An ad-hoc signature checks integrity, not publisher identity.

Bootstrap and `restore external_tools --apply` use that inventory after Homebrew succeeds. The hook reassesses each candidate and clears quarantine only for the exact saved build. It does not install DMG apps or disable Gatekeeper. After manually installing an inventoried app, preview just the hook from the repo root:

```sh
python3 scripts/backup_system/external_tools/app-quarantine.py restore
```

Add `--apply` to clear quarantine for matching builds. If a build has changed, review it and refresh the inventory on a trusted machine instead of copying its old exception.

## App settings from outside dotfiles

The **App settings** section of each preview and apply log is separate from package installation or inventory. On macOS, backup reads portable settings from app preferences or `~/Library/Application Support/`. Missing live settings do not delete saved copies.

- **Rex and Sublime Text:** backup saves their snapshots under `.config/`. External-tools restore leaves them alone; follow the standalone steps for [Rex](../../../.config/rex/README.md#sync-rex-settings) and [Sublime Text](../../../.config/sublime-text/README.md#set-up-or-restore).
- **Helium:** restore applies the saved settings automatically when the snapshot and Brewfile cask are both present. The Brewfile also installs the runtime, picker, and recovery converter for the separate [bookmark workflow](../bookmarks/README.md); Backblaze keys and Floccus settings are not restored here.
- **Pane:** restore links the [tracked theme](../../../.config/pane/README.md) when the cask is in Brewfile. Quit Pane first. No notes, storage paths, or window state are captured.

### Move Helium settings to a new Mac

Quit Helium with `Cmd+Q` to flush your latest settings, then run `backup external_tools --apply`. The [portable plist](backups/net.imput.helium.plist) is the single browser settings snapshot; it contains allowlisted preferences, browser flags, Web Store IDs, and the Catppuccin reinstall recipe when all three items are installed. Disabled Store extensions can appear as IDs only. No installed packages, raw extension databases, or duplicate copies of the profile plists are saved.

To save extension settings, use the extension’s native export, then register it from the repo root. For example, replace `/path/to/vimium-options.json` with the exported file:

```sh
python3 scripts/backup_system/external_tools/helium.py save-export vimium /path/to/vimium-options.json
```

Add `--apply` to save it in `backups/helium-exports/`. The helper checks the file before replacing an existing export. Regular external-tools backup checks the saved exports; it doesn’t operate the browser or refresh them. Re-export after changing settings. Review the files before publishing.

| `save-export` name | Export and restore in Helium |
| --- | --- |
| `stylus` | Open Style Manager and use **Export** or **Import**. |
| `dark-reader` | In Dark Reader’s Settings → Advanced, use **Export Settings** or **Import Settings**. |
| `vimium` | In Options → Backup and Restore, download or choose a backup. Use Vimium’s own exported JSON. |
| `ublock` | In Helium’s bundled uBlock dashboard → Settings, use **Back up to file** or **Restore from file**. No separate uBlock install. |
| `tampermonkey` | In Utilities, use the ZIP export or import. Choose which script data to include. Enable **Allow User Scripts** in extension Details before testing scripts. Full ZIP restore is not yet verified. |

On the new Mac, `restore external_tools --apply` installs the Helium cask and merges the saved settings before first launch. If Helium is already installed, preview just the bootstrap from the repo root:

```sh
python3 scripts/backup_system/external_tools/helium.py bootstrap
```

Quit Helium and add `--apply` to merge the settings without reinstalling packages. The bootstrap keeps an installed theme active. On a new profile, it sets a custom color that follows macOS appearance. For exact Catppuccin colors, follow the [Helium Auto Switch install order](../../global_theme_switcher/desktop/README.md#helium); the backup does not include installed themes or extension data.

Reinstall extensions yourself using the links printed by the command below. If the Catppuccin setup was captured, the first three links are in install order: Auto Switch, Mocha, Latte. Set Auto Switch to **Auto / Mocha**, and wait for Mocha to show **Ready** before installing Latte.

```sh
python3 scripts/backup_system/external_tools/helium.py extensions
```

After reinstalling, import the saved files listed by bootstrap. Treat the extension list as an inventory, not an instruction to enable everything; skip disabled items you no longer use. The snapshot doesn’t contain open or pinned tabs, windows, history, bookmarks, cookies, passwords, or website data. Use the separate [bookmark backup and recovery](../bookmarks/README.md) workflow for bookmarks. Set the default browser, search engine, startup behavior, and site permissions in the UI; Chromium protects some settings with machine-specific metadata that this backup does not copy.

A malformed snapshot or export stops before profile writes. If a profile write fails, bootstrap restores the previous file bytes. If rollback itself fails or a restore is interrupted by a crash, look for `.helium-restore-*` inside `~/Library/Application Support/net.imput.helium/`. With Helium closed, `Local State.before` and `Preferences.before` are the originals for `Local State` and `Default/Preferences`; only recover files with a corresponding `.after` marker. For those files, an absent `.before` means the file did not exist before restore. Don’t copy the `.after` files over the originals when rolling back.

### Helium migration checks

Tested with Helium 0.23.1.1 in a separate window and disposable browser directory on the same Mac. The repo bootstrap retained the saved layout, vertical-tab width, and extension-proxy preference at first launch. Recovery tests cover preview, capture, a running-browser refusal, and restoring without bringing over sessions.

| Extension or feature | Verified in the disposable profile |
| --- | --- |
| Stylus | Import reported one synthetic style added. |
| Dark Reader | Exported JSON, changed a setting, imported it, and confirmed the setting after reloading the options page. |
| Vimium | Restored a custom mapping through its backup import and confirmed the saved value. Use an actual export: the version field affects how Vimium reads it. |
| Bundled uBlock Origin | Exported from its dashboard, imported a backup with a test filter, and read the rule back after the extension restarted. No separate uBlock install. |
| Catppuccin | Simulated light → dark → light with Helium open. Auto Switch selected Latte → Mocha → Latte and the same New Tab changed between `#EFF1F5` and `#1E1E2E`. This did not change macOS appearance or measure the toolbar visually. |
| Tampermonkey | Confirmed a fresh install requires **Allow User Scripts** in the extension’s Details. The disposable import did not complete, so ZIP restore, script settings, and script execution are not verified. |

The recovery tests simulate failure of the second profile write and check that the original files are restored. Extension installs and imports are still manual. The browser test loaded Store packages unpacked in a disposable profile; it did not validate a CLI Store installer or a full migration to a second Mac.

## Obsidian on a new Mac

`restore external_tools --apply` installs the Obsidian cask, then enables the official `obsidian` CLI for your macOS account. It uses Homebrew’s `bin` directory and merges only the `cli` setting into local app preferences. It does not copy vault paths or register a vault. If Obsidian is running and the setting needs to change, quit it and rerun restore. Once the vault has synced, open it in Obsidian and run `obsidian help`. If you are moving just the vault without restoring dotfiles, enable **Settings → General → Command line interface** on the new Mac.

The separate retrieval setup installs `obsidian-knowledge-cli` globally from the [npm manifest](backups/NPMfile). On this Mac it uses Homebrew's Node/npm prefix, matching the backup inventory. Run `obsidian-note-search --setup-model` once to fetch the pinned local encoder. Then run `obsidian-knowledge-graph index` from the vault root. No vault data, credentials, model weights, or indexes are stored here. For a targeted install, run `sh local-npm/obsidian-knowledge-cli/install.sh` from this directory.

## Check recovery when adding a tool

1. **Identify the install path.** Check which manifest or manual step installs the tool. On a fresh Mac, distinguish what the installer provides from what the tool needs to behave as intended.
2. **Find where settings live.** Check existing dotfiles, the app's preferences or export feature, and any relevant location outside the repo (such as `~/Library/Preferences` or `~/Library/Application Support`). Check whether `mac_system` already owns the setting. If defaults, Stow, a repeatable setup hook, or an existing recovery path cover it, don't add a snapshot.
3. **Capture only what's missing.** For portable settings that would otherwise be lost, add a narrow allowlist or use the app's settings-only export. Keep credentials, licenses, history, caches, sessions, and machine-local data out of Git. Missing or invalid live data must not erase a good snapshot.
4. **Choose how to restore.** Use the **App settings** phase for a safe, repeatable restore after the app is installed. If restoring needs a separate install, a closed app, or a deliberate merge or overwrite, make that requirement explicit in the preview and guide; keep restore standalone when unattended setup cannot satisfy it. Don't restore the same setting from two places.
5. **Verify both directions.** Check preview is read-only and the apply log separates settings from packages. Use a disposable home or fixtures to test capture, restore, and missing inputs; confirm unrelated settings survive. Link any manual finish step from [New Mac setup](../../../docs/setup-new-mac.md#finish-manually).

## Maintainer notes

[`restore.sh`](restore.sh) owns hook order and manager checks. An unscoped npm manifest entry with a matching `local-npm/<name>/install.sh` is restored by that repository-owned installer instead of the npm registry. Inventory still records the installed package name. The Obsidian installer packs a pinned upstream checkout with the local offline and link-handling patch; it does not install an MCP server. Keep [hooks](post_install/) idempotent and out of shell startup files; Worktrunk checks its Zsh integration rather than appending startup code. Use the same npm prefix and Node version for capture and restore. Go inventory uses build metadata rather than guessing package names from binaries.
