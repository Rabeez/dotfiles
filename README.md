# macOS dotfiles

My Mac setup for launching apps, switching projects, and working in the terminal. OmniWM manages windows, Vicinae opens apps and pickers, and Rex hosts my shell, editor, and coding agents. Ghostty and tmux are the fallback.

## Contents

| Guide | What it covers |
| --- | --- |
| [Daily workflows](docs/workflows.md) | Examples of how I code, read, preview files, and move work between apps |
| [Desktop](docs/desktop.md) | OmniWM, the menu bar, Vicinae, notes, and appearance |
| [Keyboard shortcuts](docs/keyboard.md) | Which layer handles each key, from macOS to the focused TUI |
| [Terminal multiplexers](docs/multiplexers.md) | Rex as the primary setup, Ghostty and tmux as backup, with shared project and pane keys |
| [Project management](docs/project-management.md) | Open, switch, create, and clone persistent workspaces, or jump straight to an agent |
| [Terminal usage](docs/terminal.md) | Everyday shell, editing, file browsing, Markdown, Git, and local tools |
| [Coding agents](docs/agents.md) | Pi, the command palette, Neovim integration, and local work instructions |
| [Set up a Mac](docs/setup-new-mac.md) | Dependencies, installation order, and migration |
| [Back up and restore](docs/backup-and-restore.md) | Packages, app settings, macOS preferences, projects, and browser data |
| [Maintain tools](docs/maintenance.md) | App and plugin updates, patched apps, and Neovim builds from source |

## Screenshots

Rex with the session sidebar open, Neovim editing the pane navigation config, and Yazi previewing the workflow guide.

![Rex session sidebar next to Neovim and a rendered Markdown preview in Yazi](docs/assets/showcase/rex-workspace.png)

Vicinae converts USD to CAD over an OmniWM split with Rex on the left and the dotfiles README in macOS Preview on the right.

![Vicinae currency conversion over tiled Rex and Preview windows](docs/assets/showcase/vicinae-currency.png)

Pi explains the Neovim statusline with its read of the lualine configuration expanded.

![Pi showing an expanded read of the lualine config and explaining its mode, Harpoon, and diagnostic sections](docs/assets/showcase/pi-lualine.png)

## Local plugins

| App configuration | Local plugins and extensions |
| --- | --- |
| [Neovim](.config/nvim/README.md) | [Pi Workbench](.config/nvim/local/pi-workbench/README.md) |
| [Yazi](.config/yazi/README.md) | [Markdown Preview](.config/yazi/plugins/markdown-preview.yazi/README.md), [Bat Preview](.config/yazi/plugins/bat-preview.yazi/README.md), [PDF Preview](.config/yazi/plugins/pdf-preview.yazi/README.md), [EXIF Preview](.config/yazi/plugins/exif-preview.yazi/README.md), [Zoom Toggle](.config/yazi/plugins/zoom-toggle.yazi/README.md), [Toggle Status](.config/yazi/plugins/toggle-status.yazi/README.md) |
| [Pi](.pi/agent/README.md) | [Command Palette](.pi/agent/lib/command-palette/README.md), [Sidebar](.pi/agent/lib/sidebar/README.md), [Visual Polish](.pi/agent/lib/visual-polish/README.md), [Subagents](.pi/agent/lib/subagents/README.md), and [local conversation and host extensions](.pi/agent/extensions/README.md) |
| [Vicinae](.config/vicinae/README.md) | [Colors](.config/vicinae/local-extensions/colors/README.md), [Keyboard Brightness](.config/vicinae/local-extensions/keyboard/README.md), [Window Management](.config/vicinae/local-extensions/omniwm/README.md), [Pane Notes](.config/vicinae/local-extensions/pane-notes/README.md), [User actions](.config/vicinae/local-extensions/user-actions/README.md) |
| [OmniWM](.config/omniwm/README.md) | [Local OmniShell widgets](.config/omniwm/shell/widgets/README.md) |
| [OpenCode](.config/opencode/README.md) | [LSP integration](.config/opencode/lsp-support/LOCAL.md), [Rex Agent](.config/opencode/rex-agent/README.md), [Prepare Handoff](.config/opencode/prepare-handoff/README.md) |

Related configurations: [Rex](.config/rex/README.md), [Ghostty](.config/ghostty/README.md), [tmux](.config/tmux/README.md), [Zsh](.config/zsh/README.md), and [Superfile](.config/superfile/README.md).

## Inspiration

- [ThePrimeagen's power fingers](https://lexfridman.com/theprimeagen-transcript/) and [Harpoon shortcuts](https://github.com/ThePrimeagen/neovimrc/blob/master/lua/theprimeagen/lazy/local.lua) for keeping frequently used actions under easy-to-reach keys.
- [Hyprland](https://hypr.land/) for keyboard-driven tiling and workspace navigation.
- [Catppuccin](https://github.com/catppuccin/catppuccin) and its [style guide](https://github.com/catppuccin/catppuccin/blob/main/docs/style-guide.md) for consistent colors across apps; [Maple Mono](https://github.com/subframe7536/maple-font) for the terminal font.

## License

This project is [MIT licensed](LICENSE). Third-party code, fonts, themes, and other assets retain their own licenses.
