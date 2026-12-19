# Keyboard shortcuts

[Contents](../README.md) · [Desktop](desktop.md) · [Terminal](terminal.md)

Use the same directions where possible: `h` left, `j` down, `k` up, `l` right. The modifier tells you what you are moving. `Ctrl+Option+h` focuses a desktop window to the left; `Ctrl+h` is for panes or editor splits.

![Two key families across desktop, apps, and terminal: number keys jump to workspaces, tabs, or Harpoon files, while HJKL moves across tiles, panes, and Neovim splits](assets/diagrams/key-families-rails.png)

## Who handles the key?

| Layer | Examples | Where to change it |
| --- | --- | --- |
| macOS and Karabiner | Tap `Caps Lock` for `Esc`; hold it with another key for left `Ctrl`. macOS can reserve shortcuts for input sources or Mission Control. | **System Settings → Keyboard → Keyboard Shortcuts** and [Karabiner](../.config/karabiner/karabiner.json) |
| Global apps | OmniWM: `Ctrl+1…9` switches desktop workspaces; add `Shift` to move the window. Vicinae: `Ctrl+Space` opens the launcher, `Option+V` opens Clipboard History, `Option+S` opens Screenshots. | [OmniWM keymap](../.config/omniwm/config/keybindings.luau) and [Vicinae settings](../.config/vicinae/settings.json) |
| Terminal and multiplexer | Rex or tmux: `Ctrl+A`, then `f` opens the project picker; `w` switches sessions; `a` switches agents. `Ctrl+h/j/k/l` moves pane focus without the prefix. | [Rex](../.config/rex/init.lua), [Ghostty](../.config/ghostty/config), and [tmux](../.config/tmux/tmux.conf) |
| Zsh prompt | Vi mode handles command-line editing. `Tab` goes to fzf completion and fzf-tab. This applies at the shell prompt, not inside a foreground app. | [Zsh startup](../.config/zsh/README.md) |
| Foreground TUI | `Ctrl+P` opens the Pi command palette. `Space` begins a Neovim leader sequence. Left `Option+p` opens Quick Look in Yazi if the terminal forwards it as Alt. | [Pi palette](../.pi/agent/extensions/command-palette.ts), [Neovim keymaps](../.config/nvim/lua/config/keymaps.lua), and [Yazi](../.config/yazi/keymap.toml) |

`Ctrl+A`, then `f` is a sequence: release the prefix before pressing `f`. `Ctrl+Option+h` is a chord: hold both modifiers as you press `h`. `Option` is the Mac key; terminal bindings may call it `Alt` or `Meta`.

## How matched bindings work

- **Move between splits:** When Neovim is detected, Rex and tmux forward `Ctrl+h/j/k/l` instead of moving directly. Neovim's smart-splits handles the editor boundary. Otherwise the terminal or multiplexer handles pane focus.
- **Return to the last session:** Rex handles `Cmd+L` directly. Ghostty translates it to `Ctrl+A`, then `Shift+L`, which tmux routes to `sesh last`.
- **Toggle light and dark:** Rex and tmux use `Ctrl+A`, then `Shift+T`. Vicinae calls the same switcher from **Global Theme Toggle**.
- **Send `Ctrl+S` to an app:** Zsh disables XON/XOFF flow control so it does not freeze terminal output. Rex passes `Ctrl+S` through; Pi Workbench uses it to submit a prompt.

## Find a conflict

1. Check which app or window had focus and whether `Ctrl+A` was active. OmniWM's workspace is a group of desktop windows. A Rex or tmux workspace picker selects terminal sessions instead.
2. If a global shortcut never reaches the app, check macOS Keyboard Shortcuts first, especially Input Sources for `Ctrl+Space` and Mission Control for `Ctrl+number`. Then check the global app's keymap.
3. If it works at the prompt but not in the TUI, check the terminal's Option and Control handling, then the multiplexer, then the TUI's mapping. Keep [Neovim's multiplexer integration](../.config/nvim/lua/plugins/multiplexer.lua) in sync with Rex and tmux when changing pane keys.
