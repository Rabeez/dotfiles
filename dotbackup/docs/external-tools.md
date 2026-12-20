# Restore packages and portable settings

```sh
dotbackup restore external_tools
```

Add `--apply` after reviewing the plan. Use `--group homebrew`, `--group hooks`, or `--group app_settings` to run only that group. Homebrew doesn't request upgrades; language package managers install missing entries. Review [untracked install sources](../../backups/external_tools/untracked_report.txt). The hooks group checks quarantined apps even if they are not in the saved inventory and reports unresolved blockers. It applies exceptions only to matching signed builds that pass the configured checks; it does not disable Gatekeeper. See the [blocker list](recovery-blockers.md) for remaining gaps.

## Restore app settings and default handlers

Preview and apply the app settings group as the logged-in macOS user. Step 1 of [New Mac setup](../../docs/setup-new-mac.md) already runs it after package install and dotfile deployment.

```sh
dotbackup restore external_tools --group app_settings
```

Captured app preferences merge into the destination. The [handler manifest](../../backups/external_tools/file-handlers.json) is the source of truth for Finder and URL defaults. Restore verifies the saved app for each type or scheme; an app must be installed and registered first. macOS may ask for confirmation. A declined or unverified change leaves restore incomplete.

### Maintain file and URL defaults

- **File types:** In Finder, select an example file, open **Get Info**, choose the app under **Open with**, then select **Change All**.
- **Web, mail, and Magnet:** Set the default in macOS or in the relevant app. If macOS requests confirmation, accept it to complete the change.
- **Save the changes:** Run `dotbackup backup external_tools --group app_settings --apply` and review the diff in `file-handlers.json`. Capture updates resolved defaults and keeps existing entries when their current handler can’t be resolved. To drop an obsolete optional binding, remove it from the manifest after clearing the source association; otherwise a later capture can add it again.
- **Restore on another Mac:** Install the saved handlers, then run `dotbackup restore external_tools --group app_settings --apply`. If a saved handler can’t be restored automatically, use the same Finder or app setting and rerun restore. A registration with no usable default is not a saved choice; set the intended app before capturing it. Authentication callback schemes aren’t backed up.

When needed, the restore initializes Markdown Preview in the background and gracefully closes only the instance it started. Sublime Text gets the pinned Package Control bootstrap if it is missing; Sublime loads the restored package list on launch. The app settings group does not overwrite active application sessions. If installed, RetroArch receives its tracked portable UI and core options; Knowledge Atlas receives its saved appearance settings. Their reinstall sources are listed separately. Xcode loads tracked keymaps and themes from `.config/xcode`; the separate preferences snapshot restores their selection. Backup reports new or changed Xcode files for review rather than duplicating them. The VLC restore merges interface style without touching the audio device. calibre restores reviewed UI, search, and import options without copying library paths or history.

## Helium extension exports

Open the [extension manifest](../../backups/external_tools/helium-extensions/manifest.json). It lists extension names, IDs, Web Store links where available, and export files relative to the manifest. Install the extensions you want, then use each extension’s own Import or Restore menu for its listed files. Bundled items do not need reinstalling. An empty export list means there is no saved file for that extension. Helium appearance belongs to the [global theme switcher](../../scripts/global_theme_switcher/README.md).

To capture another export, use the extension’s Export or Backup menu. Review the export for passwords, tokens, account data, and private endpoints. Put the reviewed file under `~/Library/Application Support/dotbackup/helium-exports/<extension-id>/`, then run:

```sh
dotbackup backup external_tools --group app_settings --apply
```

The capture copies files in their original format, retains earlier exports, and refreshes the manifest. It does not scrape browser databases or click Export. Keep credential-bearing exports outside this repository. Browser history, sessions, and logins are not settings snapshots. See [bookmark recovery](bookmarks.md) for bookmarks.

## Calibre settings and plugins

The app settings group deploys [native Calibre files](../../.config/calibre/) and registers the tracked plugin archives with target-local paths. It also merges the saved toolbar, palette, import, viewer, editor, and plugin choices. The iCloud library is not copied. Review changes to conversion presets, templates, and plugins in dotfiles; app backup reports differences rather than making a second copy. User databases, credentials, and device bindings are not settings inputs.

## Obsidian on a new Mac

The Homebrew group installs Obsidian, the hooks group enables its official CLI, and setup installs and checks the pinned local retrieval CLI. Vault data and derived models and indexes are not settings snapshots. After vault sync, warm the optional semantic indexes only if you use them.

## Check recovery when adding a tool

Apply this checklist whenever adding, replacing, or configuring a persistent tool, even for an install-only request. Disposable project dependencies belong in the project’s own dependency manifest, not the Mac recovery inventory.

1. **Name the reinstall source.** Record the package identifier and manifest, or a supported vendor install or reproducible local build. Prefer an official source and record any version or compatibility constraint that affects restore. `Miscfile` alone is not an install path.
2. **Find what would be lost.** Check tracked config, vendor settings/export documentation, and the effective configuration in use. Inspect relevant XDG, macOS preferences, sandbox, group-container, or app-support paths by metadata and setting names; do not dump profiles. Include dependencies on macOS, such as associations the tool is expected to own. Prefer an isolated settings-change test if the effective location or setting format is unclear. Absence of a file is not proof that an app has no settings.
3. **Record one disposition per durable setting surface.** Use existing tracked config, defaults that require no capture, a repeatable hook, or a narrow settings snapshot. Put tool-dependent system settings in `external_tools` and native settings in `mac_system`. Record verified sync as a dependency, not as a local snapshot. Ignore Dock pins, login items, window/session state, history, and caches. Keep credentials, licenses, and account data out of Git; record their recovery prerequisites without their values.
4. **Implement and verify recovery.** Restore after installation, before or after first launch as the app requires. Validate input before changes; preserve unrelated preferences and the last good snapshot on capture failure. Test empty or uninitialized state, a missing or incompatible app, repeated restore, and effective read-back. Fixtures verify adapter logic; a new user or VM verifies app behavior. Where the platform itself requires consent, document it separately. Manual settings clicks are an implementation gap, not a passing restore step.
5. **Report the result.** Give the install source, settings disposition and owner, and what actually passed. Use `verified`, `defaults only`, `verified external sync`, or `incomplete`; never use `defaults only` for an uninvestigated app. A task can have an installed tool and incomplete recovery. Report any required artifact or snapshot still only in the local checkout. The repository rule applies to every tool change; register additions in the [recovery inventory](../../backups/external_tools/recovery-inventory.json). The test and CI check enforce matching records for tracked package manifests; they cannot audit ad hoc installers or infer undocumented settings.
