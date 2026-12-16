# Personal dotfiles

Personal macOS configuration. [Set up a new Mac](docs/setup-new-mac.md), or find the task you need below. Read [AGENTS.md](AGENTS.md) before editing or deploying on another machine.

```text
~/dotfiles/
|-- .config/            App and shell config, deployed by Stow
|-- .pi/agent/          Pi config, deployed by setup_pi.sh
|-- custom_agent_stuff/ Shared agent manifests, skills, and helpers
|-- scripts/
|   |-- system_setup/   Install and deploy
|   `-- utilities/      Public commands on the shell PATH
|-- dotbackup/          Backup and recovery CLI
|-- backups/            Saved inventories and portable snapshots
`-- docs/               Guides and diagram sources
```

## Find a task

| I want to… | Go to |
|---|---|
| Install or migrate a Mac | [New Mac setup](docs/setup-new-mac.md) |
| Refresh plugins, Neovim, or Pi | [Maintenance commands](scripts/system_setup/README.md) |
| Back up or restore packages, preferences, or projects | [Backup and restore](dotbackup/README.md) |
| Open projects or switch panes | [Rex and tmux](.config/rex/README.md) |
| Change shell startup or fix a missing pin | [Zsh](.config/zsh/README.md) |
| Change appearance | [Theme switcher](scripts/global_theme_switcher/README.md) and [SketchyBar](.config/sketchybar/README.md) |
| Preview Markdown or move files | [Yazi](.config/yazi/README.md) |
| Use or configure coding agents | [Shared agent guide](custom_agent_stuff/README.md), [Pi](.pi/agent/README.md), [Pi Workbench for Neovim](.config/nvim/local/pi-workbench/README.md) |
| Set up vault preferences | [Obsidian](Obsidian/Readme.md) |

Of the repo's script directories, only `scripts/utilities/` is on `PATH`. The [Stow ignore file](.stow-local-ignore) defines what Stow leaves out. Stow links files; it doesn't install plugins or restore machine state.
