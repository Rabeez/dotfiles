# Neovim configuration

The editor stays centered on the buffer. Project search is for discovery; Harpoon is for the few files I keep coming back to. The same directional keys move through editor splits and terminal panes, so changing focus does not require remembering which app owns the split. Yazi handles browsing and file moves; [Pi Workbench](local/pi-workbench/README.md) puts proposed edits in a review step instead of writing them straight to disk.

**Lualine** is a compact dashboard. Mode, Harpoon slots, and diagnostics sit on the left; workbench and update signals sit on the right. The filename lives in the winbar, and the inactive statusline stays quiet. Catppuccin keeps these cues consistent with the rest of the desktop. In Markdown, text stays editable while the renderer styles it and Snacks draws images inline.

**Lazy** loads and pins editor plugins. **Mason** manages external tools such as language servers and formatters. That separation makes a plugin restore different from a language-tool install.

[Terminal workflow](../../docs/terminal.md) · [Maintenance](../../docs/maintenance.md#build-neovim-from-source) · [Maintainer rules](AGENTS.md)
