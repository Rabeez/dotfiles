# Pi in these dotfiles

## Install and sign in

Needs `pi`, Git, Python 3, npm, and Node with zstd support (24+ recommended). Run from `~/dotfiles`:

```sh
./scripts/system_setup/setup_pi.sh
```

Setup deploys local config, installs packages, applies compatibility patches, and typechecks. It offers browser sign-in for OpenAI Codex and checks `OPENCODE_API_KEY` for OpenCode Zen/Go. In this checkout a new Zsh login shell reads that key from `~/dotfiles/Secrets/opencode_api_key` when present. Never copy keys or sign-in state into Git. Add `--skip-auth` for a deployment without prompts.

## Use and troubleshoot

| Task | Action |
|---|---|
| Find local actions or skills | `/palette`; invoke a skill with `/skill:<name>` |
| Change the sidebar or Pi preferences | `/sidebar` or `/settings` |
| Reload settings, keybindings, instructions, or extensions | `/reload`. If Pi is busy, one reload is [queued](extensions/queued-reload.ts) until it’s idle. |
| Load a patched native MCP bridge or new Pi executable | Fully restart Pi; `/reload` can't replace the native factory. |
| Check native MCP patch support without deploying | `./scripts/system_setup/setup_pi.sh --check` from the repo root |

Homebrew installs keep SDK links under the stable `opt/pi-coding-agent` prefix, so local extensions and `pi-diff` use the same SDK after Homebrew removes an old keg. After upgrading, run `pi --offline --help` to check that your extensions load without starting a session.

If an upgrade fails patch verification, check the [MCP patcher](../../scripts/lib/patch_pi_mcp.py) or [LSP patcher](../../scripts/lib/patch_pi_lsp.py) and use a supported build. An unpatched Pi can still load extensions; the native MCP status bridge requires a reviewed build. Don't bypass source or version checks. Inline images keep their aspect ratio and fit the transcript even with the local 240-column cap.

## Work-only instructions

Keep `INSTRUCTIONS_FOR_WORK.md` local and gitignored in `~/dotfiles_WORK` or `~/dotfiles`. Pi loads it when starting or reloading a session in that checkout or a subdirectory. The transcript shows a yellow notice if the rules loaded, nothing if the file is absent, or an error if Pi could not read it. Run `/reload` after changing the file.

## Where to change behavior

```text
.pi/agent/
|-- settings.template.json  Defaults and package pins
|-- extensions/             Pi lifecycle and command wiring
`-- lib/                    Shared UI, state, and rendering modules
```

See the [shared agent guide](../../custom_agent_stuff/README.md) for MCP/LSP settings and handoffs, [sidebar and status](lib/sidebar/README.md) for lifecycle data, [transcript UI](lib/visual-polish/README.md) for rendering, and [model routing](lib/subagents/README.md) for delegation. The setup script deploys tracked files individually, not through Stow. Keep Pi's runtime settings and session files local.
