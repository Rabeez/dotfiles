-- Rex configuration
--
-- Scope: tmux (~/.config/tmux/tmux.conf) and Ghostty (~/.config/ghostty/config)
-- are the only compatibility key sources. Everything Rex binds by default that is not on the allowlist
-- below is forwarded to the terminal with client.key.forward.
--
-- Extras kept by explicit request: native session/workspace pickers, MRU,
-- new-project/git-clone prompts, font sizing, Rex UI (palette, sidebar, settings, reload)
-- and ctrl+s / ctrl+alt+s for the Rex toolbar layout. Signature help in
-- Neovim uses ctrl+h for signature help, so ctrl+s stays with Rex even when
-- Neovim is focused.

-- ---------------------------------------------------------------------------
-- Disable every Rex client default outside the allowlist
-- ---------------------------------------------------------------------------
-- preview.25 predates Rex's built-in Pi resume rule. The extension reports only
-- persisted session UUIDs; no prompts, shell fragments or arbitrary flags.
rex.set("resume.trust.pi", {
  command = { "pi", "--session", rex.match.uuid },
})

-- These are the default shortcuts Rex's Mac client ships with, minus the ones
-- deliberately kept below. Binding to client.key.forward keeps the key out of
-- Rex without rex.unbind's "nothing is bound" keymap diagnostics.
local forwarded = {}
local function forward(key)
  if forwarded[key] then
    return
  end
  forwarded[key] = true
  rex.bind(key, "client.key.forward")
end

local forwarded_defaults = {
  "shift+cmd+,",
  "shift+cmd+u",
  "alt+shift+cmd+u",
  "shift+cmd+.",
  "shift+cmd+n",
  "shift+cmd+w",
  "ctrl+cmd+f",
  "cmd+n",
  "alt+cmd+n",
  "shift+cmd+t",
  "cmd+r",
  "alt+cmd+w",
  "ctrl+tab",
  "shift+cmd+]",
  "shift+cmd+[",
  "alt+cmd+u",
  "shift+cmd+left",
  "shift+cmd+right",
  "shift+cmd+up",
  "shift+cmd+down",
  "cmd+d",
  "shift+cmd+d",
  "cmd+enter",
  "alt+cmd+left",
  "alt+cmd+right",
  "alt+cmd+up",
  "alt+cmd+down",
  "alt+cmd+[",
  "alt+cmd+]",
  "alt+shift+cmd+left",
  "alt+shift+cmd+right",
  "alt+shift+cmd+up",
  "alt+shift+cmd+down",
  "alt+cmd+enter",
  "alt+cmd+m",
  "alt+shift+cmd+enter",
  "shift+cmd+enter",
  "shift+cmd+g",
  "cmd+p",
  "ctrl+cmd+i",
  "shift+cmd+c",
  "cmd+backspace",
  "cmd+left",
  "cmd+right",
  "alt+left",
  "alt+right",
  "cmd+up",
  "cmd+down",
  "cmd+y",
  "cmd+f",
  "cmd+g",
  "cmd+/",
  "cmd+.",
  "alt+cmd+f",
  "shift+cmd+s",
  "alt+cmd+t",
  "alt+shift+cmd+t",
  -- Alt+arrows are not in tmux; M-h/M-j/M-k/M-l are bound below as resize.
  "alt+up",
  "alt+down",
  -- ctrl+p is a terminal key here, not a Rex key.
  "ctrl+p",
}
for _, key in ipairs(forwarded_defaults) do
  forward(key)
end

-- The documented default table is not exhaustive: the Mac client also owns
-- keys such as ctrl+o. Forward the whole ctrl/alt space so any shortcut the
-- client ships with, or any undocumented modal default, reaches the terminal.
-- These are the only base-level keys intentionally kept by Rex.
local keep_base = {
  ["ctrl+a"] = true, -- tmux prefix sequence
  ["ctrl+w"] = true, -- ctrl+w>... palette/send-key sequences
  ["ctrl+h"] = true,
  ["ctrl+j"] = true,
  ["ctrl+k"] = true,
  ["ctrl+l"] = true,
  ["alt+h"] = true,
  ["alt+j"] = true,
  ["alt+k"] = true,
  ["alt+l"] = true,
  ["ctrl+s"] = true, -- Rex toolbar toggle, including inside Neovim
  ["ctrl+alt+s"] = true, -- Rex toolbar toggle
}

local modifier_sets = {
  "ctrl+",
  "shift+ctrl+",
  "alt+",
  "shift+alt+",
  "ctrl+alt+",
  "shift+ctrl+alt+",
}

local letters = "abcdefghijklmnopqrstuvwxyz"
for letter in letters:gmatch(".") do
  for _, mods in ipairs(modifier_sets) do
    local key = mods .. letter
    if not keep_base[key] then
      forward(key)
    end
  end
end

local digits = "0123456789"
for digit in digits:gmatch(".") do
  for _, mods in ipairs(modifier_sets) do
    forward(mods .. digit)
  end
end

local punctuation = { "[", "]", "\\", ";", "'", ",", ".", "/", "`" }
for _, mark in ipairs(punctuation) do
  for _, mods in ipairs(modifier_sets) do
    forward(mods .. mark)
  end
end

local named_keys = {
  "enter",
  "tab",
  "space",
  "backspace",
  "delete",
  "home",
  "end",
  "pageup",
  "pagedown",
  "left",
  "right",
  "up",
  "down",
  "f1",
  "f2",
  "f3",
  "f4",
  "f5",
  "f6",
  "f7",
  "f8",
  "f9",
  "f10",
  "f11",
  "f12",
}
for _, name in ipairs(named_keys) do
  for _, mods in ipairs(modifier_sets) do
    forward(mods .. name)
  end
end

-- The Mac client also has undocumented unmodified shortcuts (for example "z"
-- opens its keybinding browser). Forward bare keys too, so the only unmodified
-- keys Rex sees are sequence continuations such as ctrl+a>w.
for letter in letters:gmatch(".") do
  forward(letter)
  forward("shift+" .. letter)
end
for digit in digits:gmatch(".") do
  forward(digit)
  forward("shift+" .. digit)
end
for _, mark in ipairs(punctuation) do
  forward(mark)
  forward("shift+" .. mark)
end
for _, name in ipairs(named_keys) do
  if not keep_base[name] then
    forward(name)
  end
  forward("shift+" .. name)
end

-- ---------------------------------------------------------------------------
-- tmux helpers — navigation and resize with Neovim pass-through
-- ---------------------------------------------------------------------------
-- tmux sends C-h/C-j/C-k/C-l and M-h/M-j/M-k/M-l straight through when the
-- pane is Neovim (smart-splits), and otherwise moves/resizes Rex blocks.
local function session_of(ctx)
  if not ctx then
    return nil
  end
  if ctx.session_id then
    return ctx.session_id
  end
  if not ctx.block_id then
    return nil
  end
  local ok, resolved = pcall(rex.call, "target.resolve", {
    kinds = { "session" },
    queries = { ctx.block_id },
  })
  if not ok or not resolved then
    return nil
  end
  local result = resolved.results and resolved.results[1]
  local target = result and result.target
  return target and target.session_id
end

local function is_vim(ctx)
  local session_id = session_of(ctx)
  if not session_id or not ctx or not ctx.block_id then
    return false
  end
  local ok, proc = pcall(rex.call, "com.superlogical.terminal.process", {
    session_id = session_id,
    block_id = ctx.block_id,
    args = {},
  })
  if not ok or not proc then
    return false
  end

  local function is_editor(p)
    if not p then
      return false
    end
    local name = p.name or ""
    local path = p.path or ""
    local script = p.script or ""
    local argv0 = p.argv0 or ""
    return name:match("vim") ~= nil
      or path:match("/vim$") ~= nil
      or path:match("/nvim$") ~= nil
      or script:match("vim") ~= nil
      or argv0:match("vim") ~= nil
  end

  if is_editor(proc.foreground) then
    return true
  end
  for _, ancestor in ipairs(proc.ancestors or {}) do
    if is_editor(ancestor) then
      return true
    end
  end

  -- Fallback for wrappers: a terminal title set by Neovim still identifies an
  -- editor even when the foreground process is something else.
  local ok_title, titled = pcall(rex.call, "com.superlogical.terminal.title", {
    session_id = session_id,
    block_id = ctx.block_id,
    args = {},
  })
  if ok_title and titled then
    local title = (titled.title or ""):lower()
    if title:match("vim") then
      return true
    end
  end
  return false
end

local ctrl_keys = { left = "\008", down = "\010", up = "\011", right = "\012" }
local alt_keys = { left = "\027h", down = "\027j", up = "\027k", right = "\027l" }

local function write_key(ctx, data)
  local session_id = session_of(ctx)
  if not session_id or not ctx or not ctx.block_id then
    return false
  end
  local ok, result, err = pcall(rex.call, "com.superlogical.terminal.write", {
    session_id = session_id,
    block_id = ctx.block_id,
    args = { data = data },
  })
  if not ok then
    error(result, 0)
  end
  if not result then
    error(err, 0)
  end
  return true
end

local function nav_action(name, title, direction)
  rex.action({
    name = name,
    title = title,
    repeats = true,
    run = function(ctx)
      if is_vim(ctx) then
        return write_key(ctx, ctrl_keys[direction])
      end
      local ok, result, err = pcall(rex.call, "session.focus_direction", {
        session_id = session_of(ctx),
        direction = direction,
        wrap = true,
      })
      if not ok then
        error(result, 0)
      end
      if not result then
        error(err, 0)
      end
      return true
    end,
  })
end

nav_action("nav_left_or_nvim", "Navigate left or hand C-h to Neovim", "left")
nav_action("nav_down_or_nvim", "Navigate down or hand C-j to Neovim", "down")
nav_action("nav_up_or_nvim", "Navigate up or hand C-k to Neovim", "up")
nav_action("nav_right_or_nvim", "Navigate right or hand C-l to Neovim", "right")

local function resize_action(name, title, direction)
  rex.action({
    name = name,
    title = title,
    repeats = true,
    run = function(ctx)
      if is_vim(ctx) then
        return write_key(ctx, alt_keys[direction])
      end
      rex.client.queue("pane.resize", { direction = direction, amount = 3 })
      return true
    end,
  })
end

resize_action("resize_left_or_nvim", "Resize left or hand M-h to Neovim", "left")
resize_action("resize_down_or_nvim", "Resize down or hand M-j to Neovim", "down")
resize_action("resize_up_or_nvim", "Resize up or hand M-k to Neovim", "up")
resize_action("resize_right_or_nvim", "Resize right or hand M-l to Neovim", "right")

-- ---------------------------------------------------------------------------
-- Copy mode — use the native terminal mode, not a generic Lua key table
-- ---------------------------------------------------------------------------
-- pane.copy_mode.enter installs Rex's native vi-style copy handling:
-- h/j/k/l and arrows, w/b/e, counts, C-u/C-d, C-b/C-f, g/G, v/V/C-v,
-- y/Enter to copy and leave, and q/Escape to cancel. Native cursor motions
-- scroll through available terminal history instead of forwarding to the app.
-- Do not call client.mode.enter: that opens the generic key-table help popup,
-- overlays native copy handling, and can remain active after a native yank.
-- Alternate-screen apps (Pi/Neovim) have no history outside their viewport;
-- scroll their content inside the app before entering terminal copy mode.

-- ---------------------------------------------------------------------------
-- tmux — ~/.config/tmux/tmux.conf (prefix ctrl+a)
-- ---------------------------------------------------------------------------
-- Prefix and window/pane commands.
rex.bind("ctrl+a>ctrl+a", "pane.send_key", { key = "ctrl+a" })
rex.bind("ctrl+a>h", "pane.split", { direction = "right" })
rex.bind("ctrl+a>v", "pane.split", { direction = "down" })
rex.bind("ctrl+a>c", "client.tab.new")
rex.bind("ctrl+a>r", "client.config.reload")
rex.bind("ctrl+a>x", "pane.close")
rex.bind("ctrl+a>[", "pane.copy_mode.enter")

-- No-prefix split navigation and M-h/M-j/M-k/M-l resize.
rex.bind("ctrl+h", "nav_left_or_nvim")
rex.bind("ctrl+j", "nav_down_or_nvim")
rex.bind("ctrl+k", "nav_up_or_nvim")
rex.bind("ctrl+l", "nav_right_or_nvim")
rex.bind("alt+h", "resize_left_or_nvim")
rex.bind("alt+j", "resize_down_or_nvim")
rex.bind("alt+k", "resize_up_or_nvim")
rex.bind("alt+l", "resize_right_or_nvim")

-- Native replacements for tmux/sesh popups (Open Workspace, Switch Workspace,
-- Switch Agent, New Workspace) are bound by workspaces.lua at the bottom of
-- this file, so they are not repeated here.

-- ---------------------------------------------------------------------------
-- Ghostty — ~/.config/ghostty/config
-- ---------------------------------------------------------------------------
-- Ghostty's cmd keys inject the tmux prefix, so the intended tmux action is
-- bound directly. cmd+d / cmd+shift+d were unbound in Ghostty and stay
-- forwarded above. Visual settings are available as the command-palette action
-- "Apply Ghostty Visual Settings"; there is no key binding for them.
-- client.tab.goto numbers tabs across every session in the sidebar. Resolve
-- the position inside the active session instead, including after tab reorders.
rex.action({
  name = "session_tab_goto",
  title = "Go to Tab in Current Session",
  args = { index = "integer" },
  run = function(ctx, args)
    if not ctx.session_id or args.index < 1 or args.index > 9 then
      return
    end
    local view, err = rex.call("session.view", { session_id = ctx.session_id })
    if not view then
      error(err or "Could not read current session tabs", 0)
    end
    local tab = (view.windows or {})[args.index]
    if not tab then
      return
    end
    rex.client.queue("session.select", {
      session_id = ctx.session_id,
      window_id = tab.window_id,
    })
  end,
})
for index = 1, 9 do
  rex.bind("cmd+" .. index, "session_tab_goto", { index = index })
end
rex.action({
  name = "session_tab_step",
  title = "Step Tab in Current Session",
  args = { offset = "integer" },
  run = function(ctx, args)
    if not ctx.session_id or (args.offset ~= -1 and args.offset ~= 1) then
      return
    end
    local view, err = rex.call("session.view", { session_id = ctx.session_id })
    if not view then
      error(err or "Could not read current session tabs", 0)
    end
    local tabs = view.windows or {}
    local active = ctx.window_id or view.active_window_id
    for index, tab in ipairs(tabs) do
      if tab.window_id == active then
        local target = tabs[index + args.offset]
        if target then
          rex.client.queue("session.select", { session_id = ctx.session_id, window_id = target.window_id })
        end
        return
      end
    end
  end,
})
rex.bind("cmd+[", "session_tab_step", { offset = -1 })
rex.bind("cmd+]", "session_tab_step", { offset = 1 })
rex.bind("cmd+t", "client.tab.new")
rex.bind("cmd+w", "pane.close")
rex.bind("cmd+z", "pane.zoom")
rex.bind("cmd+l", "last_workspace")

-- ---------------------------------------------------------------------------
-- Kept Rex UI and session pickers
-- ---------------------------------------------------------------------------
-- Keep native font sizing rather than forwarding these keys into the terminal.
-- Plus is Shift+equals on US layouts; support equals without Shift as well.
rex.bind("shift+cmd+=", "client.font.increase")
rex.bind("cmd+=", "client.font.increase")
rex.bind("cmd+-", "client.font.decrease")
rex.bind("cmd+0", "client.font.reset")
rex.bind("cmd+k", "session.switch")
rex.bind("shift+cmd+p", "client.palette.toggle")
rex.bind("ctrl+w>p", "client.palette.toggle")
rex.bind("ctrl+w>ctrl+w", "pane.send_key", { key = "ctrl+w" })
rex.bind("ctrl+s", "client.tab_style.toggle")
rex.bind("ctrl+alt+s", "client.tab_style.toggle")
rex.bind("ctrl+a>b", "client.sidebar.toggle")
rex.bind("ctrl+a>s", "client.settings")
rex.bind("cmd+,", "client.settings")
rex.bind("ctrl+a>shift+r", "client.config.reload")
-- ctrl+a>shift+l (last workspace) is bound with the other native pickers in
-- workspaces.lua.

rex.action({
  name = "global_theme_toggle",
  title = "Global Theme Toggle",
  run = function()
    local script = assert(os.getenv("HOME")) .. "/dotfiles/scripts/global_theme_switcher/set-theme.sh"
    local path = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    local result, err = rex.exec({ "/bin/bash", script, "toggle" }, { env = { PATH = path } })
    if not result or not result.ok then
      error(err or (result and result.stderr) or "Global theme toggle failed", 0)
    end
  end,
})
rex.bind("ctrl+a>shift+t", "global_theme_toggle")

rex.action({
  name = "apply_ghostty_settings",
  title = "Apply Ghostty Visual Settings",
  run = function()
    -- theme = dark:Catppuccin Mocha,light:Catppuccin Latte
    rex.client.queue("client.setting.interface.appearance.scheme", { value = "auto" })
    rex.client.queue("client.setting.themes.dark.palette", { value = "Catppuccin Mocha" })
    rex.client.queue("client.setting.themes.light.palette", { value = "Catppuccin Latte" })
    rex.client.queue("client.setting.terminal.colors.palette", { value = false })
    -- custom-shader = shaders/cursor_smear.glsl
    rex.client.queue("client.setting.terminal.cursor.shaders", { value = true })
    -- font-family/font-size/adjust-cell-height (Rex splits family and style)
    rex.client.queue("client.setting.terminal.typography.font", { value = "Maple Mono NF" })
    rex.client.queue("client.setting.terminal.typography.style", { value = "Medium" })
    rex.client.queue("client.setting.terminal.typography.size", { value = 16 })
    rex.client.queue("client.setting.terminal.typography.line_height", { value = 10 })
    -- macos-option-as-alt = left
    rex.client.queue("client.setting.terminal.keyboard.option", { value = "left_sends_alt" })
    -- title = " " (do not replace the blank title with a generated one)
    rex.client.queue("client.setting.terminal.titles.prefer_generated", { value = false })
    -- window-padding-x/y = 0
    rex.client.queue("client.setting.interface.pane_padding.horizontal", { value = 0 })
    rex.client.queue("client.setting.interface.pane_padding.vertical", { value = 0 })
    -- macos-titlebar-style = hidden (closest Rex equivalent)
    rex.client.queue("client.setting.interface.toolbar.auto_hide_toolbar", { value = "hidden" })
  end,
})

-- Native replacements for tmux/sesh pickers and last-session navigation.
dofile(os.getenv("HOME") .. "/.config/rex/workspaces.lua").setup()

-- Client preferences are not rex.set settings yet. Run this once per Rex
-- client (or after changing its notification preferences) from the palette.
rex.action({
  name = "configure_agent_notifications",
  title = "Configure Shared Coding Agent Notifications",
  run = function()
    for _, setting in ipairs({ "tab_activity", "system_notifications", "dock_badge", "sounds" }) do
      rex.client.queue("client.setting.notifications.activity." .. setting, { value = true })
    end
    rex.client.queue("client.setting.notifications.activity.status_working", {
      tabs = true,
      notifications = false,
      dock_badge = false,
      sound = false,
    })
    for _, state in ipairs({ "blocked", "error", "done" }) do
      rex.client.queue("client.setting.notifications.activity.status_" .. state, {
        tabs = true,
        notifications = true,
        dock_badge = true,
        sound = true,
      })
    end
  end,
})
