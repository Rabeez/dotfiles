# Import optional desktop themes

These apps are not configured by [`set-theme.sh`](../set-theme.sh). Use each app's system-appearance setting where supported.

| App | Import or select |
|---|---|
| calibre | **Preferences > Look & feel > Adjust colors**: import [the Mocha/Latte palette](catppuccin-mocha-mauve.calibre-palette), then select **System**. |
| YouTube Music / Pear Desktop | Choose a [stylesheet](../../../.config/youtube-music/) using its deployed path under `~/.config/youtube-music/`. |
| Keynote, Xcode | Import [the Keynote template](https://github.com/catppuccin/keynote-slides) or install [the Xcode theme](https://github.com/catppuccin/xcode), then select it in the app. |
| Spotify, Raycast | Use [the Spicetify theme](https://github.com/catppuccin/spicetify) with a supported Spotify setup, or a [Raycast theme](https://github.com/catppuccin/raycast) with Raycast Pro. |

## Helium

To follow the system like Canary while using exact Catppuccin colors, set up [Catppuccin Auto Switch](https://github.com/bfmatei/catppuccin-auto-switch) once. It is an unofficial extension that requests permission to manage browser extensions and themes; its source limits changes to the official Catppuccin themes. It does not style websites, so keep using Stylus and Dark Reader.

1. In Helium’s Appearance settings, set the mode to **System**. Install [Catppuccin Auto Switch](https://chromewebstore.google.com/detail/catppuccin-auto-switch/maliigfbfppgdnpehanjabbgpokcejlh).
2. Open its popup, choose **Auto** and **Mocha**, then install the [official Mocha theme](https://chromewebstore.google.com/detail/catppuccin-chrome-theme-m/bkkmolkhemgaeaeggcmfbghljjjoofoh). Wait for Mocha to show **Ready** before installing [official Latte](https://chromewebstore.google.com/detail/catppuccin-chrome-theme-l/jhjnalhegpceacdhbplhnakmkdliaddd). The order lets the switcher keep both themes installed.
3. Leave Helium open and toggle macOS appearance using the global theme switcher. The toolbar and built-in New Tab use Catppuccin Base: `#EFF1F5` in light mode and `#1E1E2E` in dark mode. The extension checks every 30 seconds if it misses the appearance event.

The [external-tools backup](../../backup_system/external_tools/README.md#move-helium-settings-to-a-new-mac) records this setup when all three Store items are installed, even when one theme is inactive. On a fresh Mac, repeat the install order above; restore won’t install browser extensions or copy their internal storage.

A custom New Tab image or replacement extension can cover the theme colors. The local [Latte manifest](helium/latte/manifest.json) and [Mocha manifest](helium/mocha/manifest.json) are manual alternatives, not the Store themes Auto Switch recognizes.
