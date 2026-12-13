# Preview and move files in Yazi

## Preview Markdown and images

```text
Markdown in Yazi -> Piper -> Glow text in the preview pane
Image in Yazi    -> select the image directly
Full Markdown    -> glow --tui outside Yazi
```

Yazi's Markdown pane doesn't show Glow's inline images. For colors, check `glow` and the two [deployed style files](../glow/). Left `Option-p` opens macOS Quick Look when the terminal sends left Option as Alt.

## Rename or move from Neovim

1. Open Yazi with `<leader>ee`. Use `r` to rename, or cut with `x` and paste with `p` in the destination.
2. If the project's language server is running and supports file renames, Yazi forwards the operations and Neovim applies edits such as updated imports.
3. Save the changed buffers; the rename doesn't save those edits for you.

## Maintain plugins and themes

`update_yazi_plugins.sh` previews from any directory. Use `-f` to reinstall the pins in [package.toml](package.toml), or `-u` to update them. The installer only manages declared packages; keep local plugins intact. To change `theme.toml`, edit the [global switcher's source templates](../../scripts/global_theme_switcher/README.md) instead of the generated file.
