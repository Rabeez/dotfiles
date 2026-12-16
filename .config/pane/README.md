# Pane notes

In Vicinae, type `notes` and select **Continue Note**. Use `⌘N` in Pane for a blank draft, or `⌘P` to search and switch notes. The first non-blank line is the title. Stock Pane has no separate launcher commands for those actions and still registers its own global shortcut; the Vicinae extension doesn't assign one.

The external-tools Homebrew group installs Pane. To restore its portable preferences and CSS, quit Pane and run:

```sh
dotbackup restore external_tools --group app_settings --apply
```

Omit `--apply` for a preview. The restore merges preferences and copies CSS into `~/Library/Application Support/Pane/Themes/`. It leaves the vault location and notes untouched. Pane's editor and its own picker use Maple Mono NF. The accent follows macOS appearance: Latte Mauve in light mode and Mocha Mauve in dark mode. Notes, caret positions, and window placement stay outside the repo.
