# Editing these dotfiles

Use personal defaults unless local work rules are already loaded. Do not probe for work instructions in chat. Never commit work rules, credentials, or runtime state.

- For guides and READMEs, use the [personal-docs skill](custom_agent_stuff/skills/personal-docs/SKILL.md). Keep inventories in executable configs and manifests; document reasons and constraints, not line numbers. Keep generated images and their source under `docs/`; for Graphviz, use the [diagramming skill](custom_agent_stuff/skills/diagramming/SKILL.md) and match [the Mac setup diagram](docs/setup-new-mac.dot).
- Never install packages into system Python. Add third-party dependencies through the project's managed environment (Pixi or uv).
- Before changing first-party shell scripts anywhere in the repo, read the [shell-script conventions](scripts/AGENTS.md), including for launchers and the helpers they call. Keep `scripts/` off `PATH` except for `scripts/utilities/`. Preserve backup previews and keep Backblaze out of routine Mac setup. [README.md](README.md) routes to the user guides.
- Before editing a subsystem, read its relevant notes even if working from repo root: [shell and terminal integration](.config/rex/README.md#maintainer-notes), [theme switching](scripts/global_theme_switcher/README.md#maintainer-notes), [Neovim](.config/nvim/AGENTS.md), [Yazi](.config/yazi/README.md), and [shared agent config](custom_agent_stuff/README.md).
