# Maintain tools

[Contents](../README.md) · [Set up a Mac](setup-new-mac.md) · [Back up and restore](backup-and-restore.md)

Restoring missing software, reinstalling pinned plugins, and upgrading installed software are different operations. There is no command that updates everything in this repo. Run the repo scripts below from `~/dotfiles`.

## Update apps

Homebrew restore installs missing items from the [Brewfile](../backups/external_tools/Brewfile) without requesting upgrades. To upgrade an app, refresh Homebrew metadata with `brew update`, list candidates with `brew outdated`, and preview a targeted upgrade. Replace `CASK` with the cask token from the Brewfile:

```sh
brew upgrade --dry-run --cask CASK
```

Remove `--dry-run` after checking the plan. Use `--formula FORMULA` instead of `--cask CASK` for a formula. For Mac App Store apps, use **App Store → Updates**. Apps installed manually use their own update path.

| App or extension | After an update |
| --- | --- |
| Vicinae native UI | An upstream cask can replace the patched build. Rebase or rebuild the [native picker patches](../.config/vicinae/README.md#build-the-native-picker-patch) against the documented version. This is separate from rebuilding [Vicinae local extensions](../.config/vicinae/README.md#set-up-or-rebuild). |
| Pane | The [patched Pane build](../.config/pane/README.md#rebuild-without-the-global-shortcut) disables global summon. A stock app update can re-enable it. |
| Sublime Text | Check that Package Control is available. [Restore the tracked package list](../.config/sublime-text/README.md#set-up-or-restore) rather than copying its entire profile. |
| Rex | If actions are missing, reload the deployed Lua config. For appearance settings changed in the app, use the [Rex settings snapshot](../.config/rex/README.md#sync-rex-settings). |

## Install or update plugins

| Tool | Reinstall or update |
| --- | --- |
| Zsh | Run `./scripts/system_setup/setup_zsh_plugins.sh --preview`, then repeat with `--apply` to install. To update, change the approved revisions in the [Zsh pin manifest](../.config/zsh/plugins.tsv) first. Start a new shell afterward. |
| Yazi | Run `./scripts/system_setup/update_yazi_plugins.sh -f` to reinstall the pins or use `-u` to update them. Both write; `-u` changes the [Yazi manifest](../.config/yazi/package.toml). Review the diff. |
| tmux and OpenCode | `./scripts/system_setup/install_plugins.sh` installs deployed dependencies, including TPM plugins and the locked OpenCode LSP parser. It also refreshes the Zsh/Yazi pins and bat cache. It writes immediately, with no preview mode. |
| Neovim | Follow [restore Neovim plugins and tools](#restore-neovim-plugins-and-tools) for a new or repaired install. Use `:Lazy update` in Neovim for an intentional upgrade and review `lazy-lock.json`. |

## Build Neovim from source

Install Apple Command Line Tools, Git, Make, CMake, Ninja, curl, gettext, and gum. [Mac setup](setup-new-mac.md) installs the base tools. The build script uses upstream Neovim `master`, not a pinned release. It clones into `~/Programming/ThirdParty/neovim` or fast-forwards an existing clean upstream checkout. It stops rather than overwriting edits or a divergent branch.

Preview:

```sh
cd ~/dotfiles
./scripts/system_setup/install_nvim.sh --preview
```

Build and verify the installed executable:

```sh
./scripts/system_setup/install_nvim.sh --apply
"$HOME/.local/opt/neovim/bin/nvim" --version
```

It builds Release and installs under `~/.local/opt/neovim`, with no `sudo`. Open a new Zsh and run `command -v nvim` if the shell still finds a different build.

### Restore Neovim plugins and tools

After deploying the Neovim config and building the editor, run:

```sh
./scripts/system_setup/setup_nvim_plugins.sh
```

This writes immediately. It runs `Lazy! restore` against the committed lock and installs the configured Mason tools. It does not upgrade the Lazy lock. `NVIM_BIN` can override the executable. Run `:checkhealth` after installation if a provider or tool fails to load.

## Maintain Pi

Pi's host, extensions, and local compatibility patches are version-sensitive. After changing the host version, check compatibility before redeploying:

```sh
./scripts/system_setup/setup_pi.sh --check
```

To deploy the repo's Pi configuration and packages without the interactive sign-in steps:

```sh
./scripts/system_setup/setup_pi.sh --skip-auth
```

`--skip-auth` still installs and patches. Use the script without flags for interactive setup. Fully restart Pi after executable or native patch changes. See [Pi installation and sign-in](../.pi/agent/README.md#install-and-sign-in).
