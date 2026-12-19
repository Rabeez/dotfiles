# Vicinae extensions and patches

See the [desktop guide](../../docs/desktop.md#launch-search-and-copy) for everyday shortcuts and screenshots.

## Set up or rebuild

With Vicinae, Node.js/npm, and the Xcode Command Line Tools installed:

```sh
cd ~/dotfiles/.config/vicinae/local-extensions
npm ci
npm run check
npm run build
```

`vici build` compiles the source into Vicinae’s local extension directory. It does not install anything from either store. Quit and reopen Vicinae after the first build so it discovers the local command groups. The launcher settings are in [`settings.json`](settings.json). If you choose a different author in a manifest, update its `@author/name` settings key too.

## Use

- The native patch below opens the launcher on OmniWM’s focused display. Without OmniWM, it uses the focused window’s display when macOS Accessibility access is available; otherwise it follows the pointer.
- **⌥V** opens Clipboard History. Return copies. To convert a color from history, copy it first, then run **Convert Color** (`cc`). Vicinae doesn’t let a local extension add an action to the built-in Clipboard History menu.
- **⌥S** opens Vicinae’s built-in screenshot picker. With the native patch below, Return copies without pasting; the right-side preview stays unchanged.
- **Search Catppuccin Palette** searches the four palettes. Return copies HEX; the actions menu offers other formats. **Pick Color** samples the display with the macOS eyedropper and opens the formats list.
- The **OmniWM** group moves the focused window to the adjacent display’s active workspace, or toggles floating. Next/previous wrap in left-to-right order, then top-to-bottom for displays with the same horizontal origin.

- **Pane Notes → Continue Note** (`notes`) reopens the last note in [Pane](../pane/README.md) at its saved caret. In Pane, use `⌘N` for a blank note or `⌘P` to search titles and note contents.
- **User actions → Global Theme Toggle** runs Rex’s registered action when Rex is open, or the same [theme switcher](../../scripts/global_theme_switcher/README.md) as tmux’s `prefix + T` otherwise.

## Develop

```sh
cd ~/dotfiles/.config/vicinae/local-extensions
npm run dev --workspace=colors
```

Replace `colors` with the workspace for the group you want to edit. Each group has a `tsconfig.json` and a Vicinae manifest. Re-run development or the build after changing a native helper. The keyboard helper talks to macOS’s private CoreBrightness framework; a macOS update may break that interface. If a helper fails to build on a new machine, check `xcode-select -p`.

The global theme switcher already changes macOS appearance. Vicinae selects Latte or Mocha from that signal, so it does not need its own switcher hook.

## Build the native picker patch

These are app patches, not TypeScript extensions. They add Quick Look file cards, link cards, and color swatches to the clipboard preview. They make Copy the primary screenshot and recording action and save copied calculator results in Clipboard History. The ranking patch puts matching aliases first and gives applications a head start over commands; usage can still move a command ahead of an app. The teal patch colors matching text in launcher results, including rich rows and grids, without changing what matches or how results rank. Clipboard text previews choose a contrasting foreground for search matches.

On Apple Silicon, with Xcode Command Line Tools and Homebrew:

```sh
brew install cmake ninja pkg-config qt extra-cmake-modules dylibbundler
mkdir -p ~/.cache/vicinae-source
cd ~/.cache/vicinae-source
git clone --depth 1 --branch v0.31.0 https://github.com/vicinaehq/vicinae.git v0.31.0
cd v0.31.0
git apply ~/dotfiles/.config/vicinae/patches/v0.31.0-native-picker-previews.patch
git apply ~/dotfiles/.config/vicinae/patches/v0.31.0-root-search-ranking.patch
git apply ~/dotfiles/.config/vicinae/patches/v0.31.0-focused-display.patch
git apply ~/dotfiles/.config/vicinae/patches/v0.31.0-teal-search-matches.patch
cmake --preset macos-release -DLTO=OFF -DQT_DIR="$(brew --prefix qt)"
cmake --build --preset macos-release --parallel 8
PATH="$(brew --prefix qt)/bin:$PATH" make mac-bundle
```

The patched app is `build/bin/Vicinae.app`. Stop the running Vicinae before testing it; both builds use the same config and data. Keep the official app as a fallback. A normal Homebrew upgrade does not carry the patch forward.
