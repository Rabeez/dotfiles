# Switch the global theme

Use **Global Theme Toggle** in Rex or Vicinae, or `Ctrl+A`, then `Shift+T` in Rex or tmux. To select a mode explicitly or repair a partial switch, run one command from the repo root:

```sh
./scripts/global_theme_switcher/set-theme.sh dark
```

Use `light` for Catppuccin Latte; `dark` selects Mocha. Each mode sets a [bundled Unicat wallpaper](wallpapers/README.md).

[Set up Helium to follow macOS appearance](desktop/README.md#helium) with the official Catppuccin Latte and Mocha themes. It switches the browser frame, toolbar, and New Tab without a restart or a separate command.

```text
Rex / Vicinae / tmux / CLI -> set-theme.sh
                              |-- macOS appearance -> compatible apps follow
                              |-- tool palettes -> OmniWM and other adapters
                              `-- publish mode last -> Zsh refreshes at next prompt
```

If the script fails, fix the reported target and rerun the same explicit mode. Earlier updates aren't rolled back, and a failed switch doesn't publish the new mode. [Optional desktop theme imports](desktop/README.md) are separate.

## Maintainer notes

[`set-theme.sh`](set-theme.sh) owns `~/.local/state/theme-mode` and the list of configured switchers. Keep optional apps optional. Edit generated settings at their source (for example, the [Yazi Latte](yazi-latte.toml) and [Mocha](yazi-mocha.toml) templates), not the live output. To override a bundled wallpaper on one machine, set `WALLPAPER_LIGHT` or `WALLPAPER_DARK` in ignored `local.sh`. Set a variable to an empty string to leave that mode’s wallpaper unchanged. [`theme.zsh`](../../.config/zsh/theme.zsh) reads the published mode; in [`.zshrc`](../../.zshrc), initialize it before registering the prompt refresh. Check both directions without rewriting unrelated settings.
