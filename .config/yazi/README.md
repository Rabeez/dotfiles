# Yazi configuration

Yazi is where I decide whether I need to open a file at all. The preview gets most of the space; the status line starts hidden. Text gets line numbers and syntax color, and the preview can expand without giving up the file list permanently. Catppuccin follows the desktop theme rather than keeping its own appearance setting.

[Markdown Preview](plugins/markdown-preview.yazi/README.md) chooses a rendered image in Rex and a text preview in tmux. That is a deliberate difference: a preview should fit the terminal it runs in. Quick Look is the separate native window when the terminal preview is not enough. When Neovim opens Yazi, file moves can feed back into the language server instead of leaving stale imports behind.

The source-built `yazi` and `ya` in `~/.local/bin` are primary. New-Mac setup builds them from source, not Homebrew. [Rebuild and restore both together](../../dotbackup/docs/external-tools.md#recover-thirdparty-local-builds) so the file manager and its CLI stay on the same revision.

[Terminal workflow](../../docs/terminal.md#edit-and-browse-files) · [Plugin maintenance](../../docs/maintenance.md#install-or-update-plugins)
