# SketchyBar

Install with the [upstream setup guide](https://felixkratz.github.io/SketchyBar/setup). Read [sketchybarrc](sketchybarrc) to see what's enabled; a script on disk may not be loaded.

```text
sketchybarrc -> item scripts register widgets and events
Events       -> plugin scripts update the subscribed widgets
Theme switch -> colors.sh -> reload if SketchyBar is running
```

Workspace indicators listen for `aerospace_workspace_change`. Keep the rest of the bar usable without AeroSpace. Use the [theme switcher](../../scripts/global_theme_switcher/README.md) for palette changes rather than reloading over a stale palette.
