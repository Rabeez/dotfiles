# Pane notes

In Vicinae, type `notes` and select **Continue Note**. Use `⌘N` in Pane for a blank draft, or `⌘P` to search and switch notes. The first non-blank line is the title. The local build below disables Pane’s global summon shortcut without changing those in-app shortcuts or Vicinae’s launch command.

The external-tools Homebrew group installs Pane. To restore its portable preferences and CSS, quit Pane and run:

```sh
dotbackup restore external_tools --group app_settings --apply
```

Omit `--apply` for a preview. The restore merges preferences and copies CSS into `~/Library/Application Support/Pane/Themes/`. It leaves the vault location and notes untouched. Pane's editor and its own picker use Maple Mono NF. The accent follows macOS appearance: Latte Mauve in light mode and Mocha Mauve in dark mode. Notes, caret positions, and window placement stay outside the repo.

## Rebuild without the global shortcut

Stock Pane 0.7.5 has no off switch for global summon. New Mac setup invokes the shared desktop patch installer. To rebuild the pinned Pane and Vicinae apps outside setup, run from the repo root:

```sh
./scripts/system_setup/install_patched_apps.sh
```

Add `--apply` after previewing. Quit both apps before replacing them. The installer retains replaced apps outside `/Applications`. Stock updates can replace the local patches.
