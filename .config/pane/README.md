# Pane notes

In Vicinae, type `notes` and select **Continue Note**. Use `⌘N` in Pane for a blank draft, or `⌘P` to search and switch notes. The first non-blank line is the title. Stock Pane has no separate launcher commands for those actions and still registers its own global shortcut; the Vicinae extension doesn't assign one.

[External-tools restore](../../scripts/backup_system/external_tools/README.md) installs the Homebrew cask and links the [tracked stylesheet](Catppuccin.css). To apply only the theme, quit Pane and run this from the repo root:

```sh
python3 scripts/backup_system/external_tools/pane.py --apply
```

Omit `--apply` for a preview. The helper sets System appearance and selects the theme; it leaves your storage location and other settings alone. Pane's editor and its own picker use Maple Mono NF. The accent follows macOS appearance: Latte Mauve in light mode and Mocha Mauve in dark mode. Notes, caret positions, and window placement stay outside the repo.
