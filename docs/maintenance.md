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
| Vicinae native UI | An upstream cask can replace the patched build. Rebase or rebuild the [native picker patches](#build-the-native-picker-patch) against the documented version. This is separate from rebuilding [Vicinae local extensions](#build-vicinae-local-extensions). |
| Pane | The [patched Pane build](../.config/pane/README.md#rebuild-without-the-global-shortcut) disables global summon. A stock app update can re-enable it. |
| Sublime Text | Check that Package Control is available. [Restore the tracked package list](../.config/sublime-text/README.md#set-up-or-restore) rather than copying its entire profile. |
| Rex | If actions are missing, reload the deployed Lua config. For appearance settings changed in the app, use the [Rex settings snapshot](#sync-rex-settings). |

## Install or update plugins

| Tool | Reinstall or update |
| --- | --- |
| Zsh | Run `./scripts/system_setup/setup_zsh_plugins.sh --preview`, then repeat with `--apply` to install. To update, change the approved revisions in the [Zsh pin manifest](../.config/zsh/plugins.tsv) first. Start a new shell afterward. |
| Yazi | Run `./scripts/system_setup/update_yazi_plugins.sh -f` to reinstall the pins or use `-u` to update them. Both write; `-u` changes the [Yazi manifest](../.config/yazi/package.toml). Review the diff. Local previewers are not managed by these pins. Edit the [theme templates](../scripts/global_theme_switcher/README.md#maintainer-notes), not generated `theme.toml`. |
| tmux and OpenCode | `./scripts/system_setup/install_plugins.sh` installs deployed dependencies, including TPM plugins and the locked OpenCode LSP parser. It also refreshes the Zsh/Yazi pins and bat cache. It writes immediately, with no preview mode. |
| Neovim | Follow [restore Neovim plugins and tools](#restore-neovim-plugins-and-tools) for a new or repaired install. Use `:Lazy update` in Neovim for an intentional upgrade and review `lazy-lock.json`. |

Zsh installs its managed checkouts under `${XDG_DATA_HOME:-$HOME/.local/share}/zsh/plugins`. Use the same `XDG_DATA_HOME` during install and startup. The installer leaves unmanaged or locally modified checkouts alone.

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

### Fix `Invalid node type "change"` after a Neovim upgrade

Inside Neovim, run `:lua vim.print(vim.api.nvim_get_runtime_file("parser/diff.so", true))`. If an old `lazy/nvim-treesitter/parser/diff.so` is listed before the bundled parser, it can shadow the parser that matches Neovim's built-in diff query. This can also break Markdown files with fenced `diff` blocks.

Close Neovim and move only the legacy `diff.so` outside the runtime path. Keep the bundled parser and any other installed parsers. Restart Neovim and run `:lua assert(vim.treesitter.query.get("diff", "highlights"))`; it should return without an error.

## Maintain Pi

Pi's host, extensions, and local compatibility patches are version-sensitive. After changing the host version, check compatibility before redeploying:

```sh
./scripts/system_setup/setup_pi.sh --check
```

To deploy the repo's Pi configuration and packages without the interactive sign-in steps:

```sh
./scripts/system_setup/setup_pi.sh --skip-auth
```

`--skip-auth` still installs and patches. Use the script without flags for interactive setup. Fully restart Pi after executable or native patch changes. For interactive setup, follow the [sign-in notes](#install-and-sign-in-to-pi).

### Install and sign in to Pi

Needs `pi`, Git, Python 3, npm, and Node with zstd support (24+ recommended). Run from `~/dotfiles`:

```sh
./scripts/system_setup/setup_pi.sh
```

Setup deploys local config, installs packages, applies compatibility patches, and typechecks. It offers browser sign-in for OpenAI Codex and checks `OPENCODE_API_KEY` for OpenCode Zen/Go. In this checkout a new Zsh login shell reads that key from `~/dotfiles/Secrets/opencode_api_key` when present. Never copy keys or sign-in state into Git. Add `--skip-auth` for a deployment without prompts.

### Troubleshoot a Pi upgrade

`/reload` refreshes configuration; a busy session queues one reload. After upgrading, `pi --offline --help` checks that local extensions load without starting a session. If patch verification fails, check the [MCP patcher](../scripts/lib/patch_pi_mcp.py) or [LSP patcher](../scripts/lib/patch_pi_lsp.py) and use a supported build. Do not bypass the checks. Fully restart for changes to native bridges.

## Maintain Vicinae

### Build Vicinae local extensions

With Vicinae, Node.js/npm, and the Xcode Command Line Tools installed:

```sh
cd ~/dotfiles/.config/vicinae/local-extensions
npm ci
npm run check
npm run build
```

`vici build` compiles the source into Vicinae’s local extension directory. It does not install anything from either store. Quit and reopen Vicinae after the first build so it discovers the local command groups. The launcher settings are in [Vicinae settings](../.config/vicinae/settings.json). If you choose a different author in a manifest, update its `@author/name` settings key too.

### Develop a Vicinae extension

```sh
cd ~/dotfiles/.config/vicinae/local-extensions
npm run dev --workspace=colors
```

Replace `colors` with the workspace for the group you want to edit. Each group has a `tsconfig.json` and a Vicinae manifest. Re-run development or the build after changing a native helper. The keyboard helper talks to macOS’s private CoreBrightness framework; a macOS update may break that interface. If a helper fails to build on a new machine, check `xcode-select -p`.

The global theme switcher already changes macOS appearance. Vicinae selects Latte or Mocha from that signal, so it does not need its own switcher hook.

### Build the native picker patch

These are app patches, not TypeScript extensions. They add Quick Look file cards, link cards, and color swatches to the clipboard preview. They make Copy the primary screenshot and recording action and save copied calculator results in Clipboard History. The ranking patch puts matching aliases first and gives applications a head start over commands; usage can still move a command ahead of an app. The teal patch colors matching text in launcher results, including rich rows and grids, without changing what matches or how results rank. Clipboard text previews choose a contrasting foreground for search matches.

New Mac setup invokes the [desktop patch installer](../scripts/system_setup/install_patched_apps.sh) for both Vicinae and Pane. From the repo root, preview with:

```sh
./scripts/system_setup/install_patched_apps.sh
```

Add `--apply` after reviewing. Quit both apps first. The installer checks the pinned source commits, builds and verifies each bundle, and keeps replaced apps under `~/.local/state/dotfiles/patched-apps/`. A stock Homebrew upgrade does not carry the patch forward.

## Maintain Rex

### Install the last-session observer

Press `Cmd+L` (or `Ctrl+A`, then `Shift+L`) to toggle between the two most recently selected sessions. Rex project and workspace actions record selections directly. For sidebar clicks and stock Rex navigation that Lua can't see, install the local observer after deploying this config:

```sh
sh ~/.config/rex/install-session-observer.sh
```

Allow the installed `rex-session-observer` in **System Settings → Privacy & Security → Accessibility** and approve its Automation request for Rex. Then switch sessions twice to seed the history. If clicks aren't recorded, check `~/Library/Application Support/local.rex.session-observer/observer.log`. Neither the per-Mac permissions nor the MRU database should be backed up. Without the observer, configured actions and the session invoking `Cmd+L` still update the list, but intermediate native selections aren't recorded.

### Sync Rex settings

Rex writes Settings changes to macOS preferences, not `init.lua`. The [portable plist](../backups/external_tools/com.superlogical.rex.plist) includes custom themes, transparency, blur, and Developer Mode.

After editing settings in Rex, run `dotbackup backup external_tools --group app_settings --apply`. On another Mac, install Rex and deploy the dotfiles. Quit Rex, then run from another terminal:

```sh
dotbackup restore external_tools --group app_settings --apply
```

Reopen Rex afterward. The installer merges the saved keys without replacing session history, window positions, connection state, or machine-local permissions. It does not reset keys absent from the snapshot. Keep shared shortcuts in `init.lua`. Running **Apply Ghostty Visual Settings** afterward can override overlapping preferences.
