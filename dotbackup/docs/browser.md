# Back up and restore Helium

`browser` replaces the `bookmarks` target and the Helium portion of `external_tools --group app_settings`. The backup destinations have not changed: encrypted bookmark versions stay in Backblaze, and reviewed Helium settings and extension exports live in [`backups/browser/`](../../backups/browser/). The older `backups/external_tools/` copies are no longer inputs. The publisher credentials and Floccus configuration do not move.

| Component | Backup | Restore |
| --- | --- | --- |
| `bookmarks` | Existing [encrypted publish](bookmarks.md) from a supported Chromium source | Confirmed replacement of a local Helium tree, or isolated XBEL and HTML staging |
| `extensions` | Helium inventory and reviewed export files linked by extension ID | Verify installed IDs and export files; optionally open missing store listings for approval |
| `settings` | Allowlisted Helium profile, browser-wide Local State, and macOS app preferences | Merge into an existing Helium profile; keep unrelated settings and save private originals |

No flags means all three components. Use `--only` with a comma-separated list to leave the other components untouched. Default, `--preview`, and `--dry-run` never write. `--online` checks only the bookmark service, without publishing or restoring. `dotbackup doctor` validates the tracked settings and extension inputs without networking.

## Restore extensions and settings

1. Install Helium from the Homebrew inventory if needed (`brew install --cask helium-browser`). Open the destination profile once, find its directory name under `helium://version`, then quit Helium completely. The CLI does not install the browser or create a profile.
2. Preview, then apply. `Default` is assumed for settings and extensions when no profile is named.

```sh
dotbackup restore browser --only extensions,settings --helium-profile Default
```

```sh
dotbackup restore browser --only extensions,settings --helium-profile Default --apply
```

The restore report identifies what’s installed and lists remaining steps with paths to the actual exports. Add `--open-extension-stores` to open missing Web Store listings in that profile; you still approve installation in Helium. Install external extensions from their original trusted source. Open each extension’s Import or Restore screen to load its linked export. An empty export list means no reviewed export is available. Sign in and grant permissions separately; the CLI does not force-install extensions, copy extension databases, or certify that manual imports ran. Themes remain owned by the [global theme switcher](../../scripts/global_theme_switcher/README.md).

Some settings, such as hardware acceleration and macOS menu shortcuts, are shared by all Helium profiles. The [allowlist](../internal/recovery/helium_policy.go) excludes accounts, cookies, passwords, histories, and sessions. Browser-wide and profile originals are staged under `~/.local/state/dotbackup/browser/`. Keep those copies private.

## Replace Helium bookmarks

Quit Helium and choose the destination explicitly. If the profile has an account bookmark store, direct replacement refuses; use `--stage-bookmarks` instead. The native replacement preserves the published folder structure and URLs, not original Chromium IDs, favicons, or dates that XBEL does not carry.

```sh
dotbackup restore browser --only bookmarks --helium-profile Default
```

```sh
dotbackup restore browser --only bookmarks --helium-profile Default --apply
```

Check the proposed source, cloud version, and link count before confirming. The command replaces the Bar, Other, and Mobile roots; it does not merge them or publish anything. Review the restored tree in Helium before running another sync or publish. If you need to undo it, quit Helium, move the new `Bookmarks` and any regenerated `Bookmarks.bak` or `EncryptedBookmarks*` files out of the profile, and copy the actual files from the reported `bookmarks-rollback.*` directory back into it. Do not copy `.absent` markers.

For download credentials, staging without replacement, and publish guards, see [encrypted bookmarks](bookmarks.md).

## Capture local settings and extension exports

Export custom settings through the extension’s own export screen. Review the file for secrets, private endpoints, and personal data before placing it under `~/Library/Application Support/dotbackup/helium-exports/<extension-id>/`. The inbox is not in Git. The backup copies reviewed files verbatim, retains earlier exports, and writes their relative paths into the [manifest](../../backups/browser/helium-extensions/manifest.json). Don’t use it for Floccus credentials or other account exports.

Quit Helium so its settings are flushed. The `--only` below makes these runs entirely local; use the separate [bookmark publish procedure](bookmarks.md) for Backblaze.

```sh
dotbackup backup browser --only extensions,settings --helium-profile Default
```

```sh
dotbackup backup browser --only extensions,settings --helium-profile Default --apply
```

Review the changes in `backups/browser/` before committing them. Mac setup Step 2 restores settings and checks extensions after Helium is initialized. Its separate bookmark checkpoint stages a copy only; use the explicit restore command above for replacement.
