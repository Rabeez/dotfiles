# Zsh configuration

The shell should feel the same in a fresh Rex pane or a non-login tmux pane. It loads pinned plugins without installing anything at startup, and reports missing startup dependencies instead of quietly changing behavior. History, vi editing, and fuzzy completion belong at the prompt, not inside a foreground TUI.

Vi mode initializes before fzf and Starship. fzf owns Tab and delegates to fzf-tab; flow control stays off so Ctrl-S reaches the application. The prompt reads the published theme at the next prompt, and OSC 7 tells the terminal where the pane is working. Keep the per-pane environment available in interactive non-login shells too.

[Keyboard ownership](../../docs/keyboard.md) · [Plugin maintenance](../../docs/maintenance.md#install-or-update-plugins)
