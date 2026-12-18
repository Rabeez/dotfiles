# Pane notes

In Vicinae, type `notes` and select **Continue Note**. Use `⌘N` in Pane for a blank draft, or `⌘P` to search and switch notes. The first non-blank line is the title. The local build below disables Pane’s global summon shortcut without changing those in-app shortcuts or Vicinae’s launch command.

The external-tools Homebrew group installs Pane. To restore its portable preferences and CSS, quit Pane and run:

```sh
dotbackup restore external_tools --group app_settings --apply
```

Omit `--apply` for a preview. The restore merges preferences and copies CSS into `~/Library/Application Support/Pane/Themes/`. It leaves the vault location and notes untouched. Pane's editor and its own picker use Maple Mono NF. The accent follows macOS appearance: Latte Mauve in light mode and Mocha Mauve in dark mode. Notes, caret positions, and window placement stay outside the repo.

## Rebuild without the global shortcut

Stock Pane 0.7.5 has no off switch: an empty or invalid shortcut restores the default. With Xcode Command Line Tools and Node.js/npm, build the patched app:

```sh
mkdir -p ~/.cache/pane-source
cd ~/.cache/pane-source
git clone --depth 1 --branch v0.7.5 https://github.com/ColeMei/pane.git v0.7.5
cd v0.7.5
git apply ~/dotfiles/.config/pane/patches/v0.7.5-disable-global-hotkey.patch
PANE_VERSION=0.7.5 PANE_BUILD=0.7.5 bash Scripts/build-app.sh
```

Quit Pane and move the stock app out of `/Applications` before replacing it with `build/Pane.app`. Both builds use the same settings and notes. Keep the stock app outside `/Applications` as a fallback. A stock update from Homebrew or Pane replaces the patched build and re-enables the shortcut.
