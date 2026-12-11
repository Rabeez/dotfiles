# Back up or restore macOS preferences

Needs macOS, gum, and Python 3. On the **source** Mac, preview with `backup mac_system`. Add `--apply` to refresh the capture in [`backups/`](backups/). Review it before publishing; configured values such as text replacements may be private.

On the **target** Mac, preview with `restore mac_system`. Add `--apply` to write preferences and restart affected UI processes, not the Mac.

```text
Stage and validate inputs + save rollback settings
  -> apply curated defaults -> merge selected saved settings
```

[Curated modules](modules/) supply defaults; [the portable merge](lib/portable.py) takes precedence for selected settings such as the screenshot directory, Dock, and Finder preferences. Fresh snapshots can relocate home-relative paths. This is not a wholesale import of preference domains or recents.

## What needs manual attention

- **Finder favorites:** `finder-favorites.plist` is a local archive, not a tracked preference snapshot. Transfer it privately if restoring to the same home path and macOS major version. If drives or targets changed, re-pin the affected favorites.
- **Accounts and Guest User policy:** configure manually.
- **Partial failure:** restore is not transactional. Use the rollback directory printed by the script under `~/.local/state/dotfiles/mac-restore/`. It records absent settings and preserves the previous Finder favorites archive when present. On the same Mac, use `defaults import DOMAIN /path/to/rollback/DOMAIN.plist` for a specific domain after replacing the placeholders. Do not import whole rollback domains on a different Mac.
