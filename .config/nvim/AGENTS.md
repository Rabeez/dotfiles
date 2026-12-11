# Neovim Lua

```text
.config/nvim/
|-- lua/config/        Personal options, commands, and mappings
|-- lua/plugins/       Lazy specs and managed dependencies
`-- local/<plugin>/    Standalone plugins and their own tooling roots
```

- Register local plugins with a `dir` spec. Keep personal mappings and options in the config. Use LuaJIT-compatible Lua, local variables, and documented Neovim APIs. Keep imports side-effect free; register commands and autocmds in `setup()` or a guarded `plugin/` entry point. Name augroups, scope buffer mappings and autocmds, and schedule editor calls from fast events.
- Use LuaLS annotations for public interfaces, options, state, and callbacks where inference is unclear. Fix errors rather than weakening checks or casting to `any`. For a new local plugin, copy the [example `.luarc.json`](local/pi-workbench/.luarc.json) and link `.stylua.toml` to `../../.stylua.toml`. Declare only needed libraries; use `lua/?.lua` and `lua/?/init.lua` for modules. Keep `.luarc.jsonc` at the config root for LazyDev.
- Add servers to the [LSP spec](lua/plugins/lsp.lua) and formatters to the [formatting spec](lua/plugins/linting_formatting.lua); see the [shared manifest](../../custom_agent_stuff/config/lsp.json) for agent launch settings. Preserve [Rex and tmux navigation](lua/plugins/multiplexer.lua). Check [filetree.lua](lua/plugins/filetree.lua) before changing directory buffers: Neo-tree must not hijack netrw when Yazi owns directory interception.
- Check changed Lua with LuaLS and `stylua --check`. Set `VIMRUNTIME` from the custom Neovim build before CLI LuaLS checks. Prefer a headless smoke test for runtime changes.
