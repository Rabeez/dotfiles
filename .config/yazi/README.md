# Preview and move files in Yazi

## Preview Markdown and images

Select a `.md` or `.markdown` file to preview it. In Rex, Yazi uses mddog for an image preview with the global Catppuccin theme. Inside tmux, it uses Piper and Glow for a text preview without inline images. Press `+` to expand the preview; Markdown keeps a reading-width cap so Yazi doesn’t shrink the text to fit an oversized image. Outside Yazi, run `mdd` to browse Markdown files or `mdd README.md` to read one.

On a new Mac, restore the [Homebrew tools](../../dotbackup/docs/external-tools.md) and deploy the [mddog settings](../mddog/config.toml) with the dotfiles. Left `Option-p` opens macOS Quick Look when the terminal sends left Option as Alt.

## Rename or move from Neovim

1. Open Yazi with `<leader>ee`. Use `r` to rename, or cut with `x` and paste with `p` in the destination.
2. If the project's language server is running and supports file renames, Yazi forwards the operations and Neovim applies edits such as updated imports.
3. Save the changed buffers; the rename doesn't save those edits for you.

## Maintain plugins and themes

`update_yazi_plugins.sh` previews from any directory. Use `-f` to reinstall the pins in [package.toml](package.toml), or `-u` to update them. The installer manages Piper through the manifest and leaves the [local Markdown previewer](plugins/markdown-preview.yazi/main.lua) intact. To change `theme.toml`, edit the [global switcher's source templates](../../scripts/global_theme_switcher/README.md) instead of the generated file.
