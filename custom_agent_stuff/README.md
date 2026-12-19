# Shared agent configuration

Edit the shared source here, then sync it into the target harness. Keep runtime state and sign-in data out of Git.

## Deploy and sync

Pi is deployed file-by-file by [setup_pi.sh](../scripts/system_setup/setup_pi.sh), not Stow. See [Pi install and sign-in](../docs/maintenance.md#install-and-sign-in-to-pi). Do not adopt Pi runtime files with Stow.

Change the appropriate manifest under [config/](config/). From the repo root, check what needs syncing:

```sh
python3 custom_agent_stuff/sync_config.py mcp --check
python3 custom_agent_stuff/sync_config.py lsp --check
```

Remove `--check` to update the generated configs. Pi setup syncs both; redeploy any separate OpenCode copy after changing launch fields. See [OpenCode LSP setup](../.config/opencode/lsp-support/LOCAL.md) for its local wiring.

Copy or link the complete skill directory into `.agents/skills/` or `~/.agents/skills/` for Pi, or `~/.config/opencode/skills/` for OpenCode. Reload skill discovery afterward. Follow the [skill authoring conventions](AGENTS.md) when adding or updating a skill.

## Save or pass on a research handoff

From an idle Pi or local OpenCode conversation, use `/prepare-handoff-doc-only` to save a Markdown brief and keep the current session, or `/prepare-handoff-e` to save it and start a fresh session with a kickoff. Both accept focus text and have palette actions. Follow the path in the receipt. [The shared handoff helper](lib/handoff.ts) owns command metadata and storage conventions.
