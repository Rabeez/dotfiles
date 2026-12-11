# Neovim Markdown reader

Use `mdview README.md` in Zsh to read one Markdown file without editing it. Set up the [main Neovim profile](../nvim/init.lua) first; the reader shares its plugins, parsers, mappings, and theme. Glow still serves Yazi’s preview pane and directory browsing.

To launch the same profile directly:

```sh
NVIM_APPNAME=nvim-mdview nvim -R -- README.md
```
