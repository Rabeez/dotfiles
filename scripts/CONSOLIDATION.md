# Personal/work workflow consolidation

## History and scope

- Work began with independent root commit `b509324` ("Init from personal dots")
  on 2025-08-04. It shares no Git ancestor with personal. The closest personal
  snapshot by date is `b3e2621` on the same day.
- Reviewed the work history through `eb68b1a` (2026-11-04) against personal
  `3a318cd` (2026-11-26), comparing final trees as well as commits because
  previous manual syncs have different commit IDs.
- Changes are staged only. No commits, pushes, package installation, stow
  deployment, theme switching, or live configuration reloads were performed.

## Included

- Pi: pinned packages, local extensions and tests, sidebar, palette, plan mode,
  questions, notifications, session tools, themes, LSP, and tmux-scout adapter.
  Subagents inherit the selected personal model instead of an internal gateway.
  The internally pinned watchdog is disabled. Favorites use public providers.
- Neovim: Copilot/NES and statusline (replaces Supermaven), plugin lock updates,
  mini.icons completion, workspace Pyrefly diagnostics, Lua root detection,
  public Mason pip index, JSON/SQL formatter updates. Personal Odin support and
  the empty project-format exclusion list remain intact.
- tmux: OpenCode/Pi picker, manual refresh (`prefix+A`), keybind palette
  (`prefix+?`), extended-key encoding, documented bindings, restore coordination.
  Missing scout state no longer prevents process-tree discovery.
- Herdr: picker filtering fixes; `ctrl+s` reaches applications and `prefix+b`
  remains the sidebar toggle.
- Marimo Catppuccin CSS/system theme and Pyrefly, agent-document icons/colors
  in eza/yazi, Btop and delta updates, gh-dash colors/pager/lazygit shortcut,
  Zed settings, dual-Shift → F13 Karabiner shortcut, Raycast scripts.
- Unified `scripts/agent_usage.sh`; the existing OpenCode-specific report is
  retained for compatibility.
- Package backup/restore supports npm/pnpm/Yarn Classic/Bun. Shared package
  additions are merged into manifests without removing personal applications.
- Shared visualization skill and relative harness links, safer backup scripts.

## Deliberately excluded or preserved

- Cursor and Doom Emacs are excluded at the user's request.
- No work instruction/planning files, internal providers, work MCP services,
  proxy endpoints, credentials, pip configuration, work project paths, AWS/
  Databricks/syncher shell settings, work helper scripts, or work bootstrap
  workspaces were imported.
- No machine-generated macOS preference/Dock backups, authentication state,
  Homebrew trust snapshot, plugin-installation state, or vendor gitlink changes.
- Kept personal AeroSpace, SketchyBar (including its live theme behavior),
  Superfile, Obsidian/browser backups, shell banner and secret loading,
  project layout, wallpaper overrides, terminal settings, and newer OpenCode V2
  CLI/plugins/Herdr integration. OpenCode receives only the shared compaction/
  output limits; legacy plugin definitions and gateway routing were not copied.
- The pre-existing dirty tmux-scout checkout was left untouched and unstaged.
- Neovim's lockfile changed again after staging during final verification.
  The intended imported lockfile is staged; the later working-tree changes are
  left unstaged for review rather than overwritten or silently included.
- The work pip file contains embedded credentials; it was not copied.
  Rotate those credentials separately if they remain active.

## Validation and activation

- Bash/Zsh, JSON/TOML, Python, Ruby Brewfile, all Neovim Lua, and all 47 Pi
  TypeScript files passed syntax checks.
- tmux config and the new bindings passed on an isolated server without
  executing plugins or touching the running server.
- Pi's full test command passed 25 tests; nine test files cannot load because
  the Pi SDK/TUI dependencies are not installed. Full typechecking and an
  interactive startup remain unverified.
- `stow --simulate --verbose .` passed; no links were deployed.

After reviewing, install the desired dependencies, stow as usual, and run
`scripts/setup_pi.sh` to resolve Pi packages, link the installed host SDK, and
typecheck. Authenticate Pi against a personal provider and choose a model from
its actual catalog. Run `npm --prefix .pi/agent test` afterward. Neovim needs
its usual Lazy sync and Copilot authentication. Marimo/Pyrefly/Ruff belong in
each project's Pixi environment.
