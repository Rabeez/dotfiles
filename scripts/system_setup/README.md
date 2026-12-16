# Setup and maintenance commands

For a new machine, follow [New Mac setup](../../docs/setup-new-mac.md). After setup, these commands are on Zsh's `PATH` and run from any directory:

| Task | Command |
|---|---|
| Preview pinned Zsh plugin setup | `setup_zsh_plugins.sh` (add `--apply` to install missing pins) |
| Reinstall pinned Yazi plugins | `update_yazi_plugins.sh -f` (use `-u` to update pins) |
| Rebuild bat's syntax cache | `bat cache --build` |
| Install missing tmux plugins | `prefix + I` in tmux (TPM comes from Homebrew) |
| Build Neovim | `install_nvim.sh --apply` (omit `--apply` to preview; needs Homebrew build tools) |
| Restore Neovim plugins and tools | `setup_nvim_plugins.sh` |
| Redeploy Pi without sign-in prompts | `setup_pi.sh --skip-auth` |
| Refresh all plugin dependencies | `install_plugins.sh` (writes; run after Stow) |

Neovim builds from the upstream `master` checkout at `~/Programming/ThirdParty/neovim` into `~/.local/opt/neovim`. The [build script](install_nvim.sh) refuses dirty, diverged, or unrelated checkouts; it won't overwrite local work. Open Neovim afterward for any editor-managed downloads.

To recover settings for a single app without reinstalling packages, use its standalone preview: [`scripts/system_setup/setup_rex.sh`](setup_rex.sh) for [Rex](../../.config/rex/README.md#sync-rex-settings), the [Sublime Text restore helper](../../.config/sublime-text/README.md#set-up-or-restore), or the [Helium bootstrap](../backup_system/external_tools/README.md#move-helium-settings-to-a-new-mac).

## How deployment is split

```text
configure
|-- Compatibility check: native Pi MCP patch before deployment
|-- Stow: simulate, then link configs; no adoption
|-- Plugin setup: Zsh pins, bat, Yazi, OpenCode parser, isolated TPM
|-- Neovim: build, then restore Lazy and Mason dependencies
`-- Pi: deploy files, install packages, patch, and check
```

[Plugin setup](install_plugins.sh) checks out Zsh pins from their [manifest](../../.config/zsh/plugins.tsv), not from Homebrew. See the [Zsh guide](../../.config/zsh/README.md#repair-plugins) if the installed checkouts don't match the recipe.

Use TPM for tmux plugins, not `git submodule update --init`. The `tmux-scout` checkout is local; run `install_plugins.sh` after installing it with TPM to apply the [OpenCode v2 patch](../integrations/tmux/tmux-scout-opencode-v2.patch). If the patch stops applying after an upstream update, setup leaves the checkout untouched and reports the conflict.
