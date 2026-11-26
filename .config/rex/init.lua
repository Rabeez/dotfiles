-- Rex configuration
-- Migrated from tmux, Zellij, Herdr, Ghostty, kitty and WezTerm.
-- The original init.lua was empty, so every line below is new; each source has
-- its own clearly commented section.

-- ---------------------------------------------------------------------------
-- Shared: key modes
-- ---------------------------------------------------------------------------
-- Zellij's modal key tables and Herdr's resize mode become Rex key modes.
-- Every source mode is exclusive: keys outside the mode do nothing.
rex.mode("locked", { exclusive = true })
rex.mode("resize", { exclusive = true })
rex.mode("pane", { exclusive = true })
rex.mode("move", { exclusive = true })
rex.mode("tab", { exclusive = true })
rex.mode("scroll", { exclusive = true })
rex.mode("search", { exclusive = true })
rex.mode("entersearch", { exclusive = true })
rex.mode("renametab", { exclusive = true })
rex.mode("renamepane", { exclusive = true })
rex.mode("session", { exclusive = true })
rex.mode("tmux", { exclusive = true })

-- Required once for Herdr's resize mode; also Zellij's shared Enter/Esc exits.
rex.bind("resize/enter", "client.mode.exit")
rex.bind("resize/escape", "client.mode.exit")

-- One wrapper shared by every Zellij binding that runs an action and then
-- returns to normal mode (see ~/.config/zellij/config.kdl:14).
rex.action{
  name  = "then_normal",
  title = "Run an action and return to normal mode",
  args  = { action = "string", args = "object?" },
  run   = function(ctx, args)
    rex.client.queue(args.action, args.args or {})
    rex.client.queue("client.mode.exit_all")
  end,
}

-- ---------------------------------------------------------------------------
-- tmux — ~/.config/tmux/tmux.conf (prefix ctrl+a)
-- ---------------------------------------------------------------------------
rex.bind("ctrl+a>ctrl+a", "pane.send_key", { key = "ctrl+a" })
rex.bind("ctrl+a>1", "client.tab.goto", { index = 1 })
rex.bind("ctrl+a>2", "client.tab.goto", { index = 2 })
rex.bind("ctrl+a>3", "client.tab.goto", { index = 3 })
rex.bind("ctrl+a>4", "client.tab.goto", { index = 4 })
rex.bind("ctrl+a>5", "client.tab.goto", { index = 5 })
rex.bind("ctrl+a>h", "pane.split", { direction = "right" })
rex.bind("ctrl+a>v", "pane.split", { direction = "down" })
rex.bind("ctrl+a>c", "client.tab.new")
rex.bind("ctrl+a>r", "client.config.reload")
rex.bind("ctrl+a>x", "pane.close")

-- tmux's no-prefix split navigation, ~/.config/tmux/tmux.conf:148-152:
--   bind-key -n C-h if -F "#{@pane-is-vim}" 'send-keys C-h'  'select-pane -L'
-- A key function gets ctx.block_id but not always ctx.session_id, so resolve
-- the session from the block. In Vim write the control byte directly; outside
-- Vim move focus on the server. Zellij's option/alt navigation stays disabled.
local function session_of(ctx)
  if not ctx then return nil end
  if ctx.session_id then return ctx.session_id end
  if not ctx.block_id then return nil end
  local ok, resolved = pcall(rex.call, "target.resolve", {
    kinds = { "session" }, queries = { ctx.block_id },
  })
  if not ok or not resolved then return nil end
  local result = resolved.results and resolved.results[1]
  local target = result and result.target
  return target and target.session_id
end

local function is_vim(ctx)
  local session_id = session_of(ctx)
  if not session_id or not ctx or not ctx.block_id then return false end
  local ok, proc = pcall(rex.call, "com.superlogical.terminal.process", {
    session_id = session_id,
    block_id = ctx.block_id,
    args = {},
  })
  if not ok or not proc then return false end

  local function is_editor(p)
    if not p then return false end
    local name = p.name or ""
    local path = p.path or ""
    local script = p.script or ""
    local argv0 = p.argv0 or ""
    return name:match("vim") ~= nil or path:match("/vim$") ~= nil
      or path:match("/nvim$") ~= nil or script:match("vim") ~= nil
      or argv0:match("vim") ~= nil
  end

  if is_editor(proc.foreground) then return true end
  for _, ancestor in ipairs(proc.ancestors or {}) do
    if is_editor(ancestor) then return true end
  end
  return false
end

local ctrl_keys = { left = "\008", down = "\010", up = "\011", right = "\012" }

local function nav_or_nvim(direction)
  return function(ctx)
    local session_id = session_of(ctx)
    if not session_id or not ctx or not ctx.block_id then return false end
    local method, args
    if is_vim(ctx) then
      -- tmux 'send-keys C-h': give the byte to Neovim/smart-splits.
      method = "com.superlogical.terminal.write"
      args = { session_id = session_id, block_id = ctx.block_id,
               args = { data = ctrl_keys[direction] } }
    else
      method = "session.focus_direction"
      args = { session_id = session_id, direction = direction, wrap = true }
    end
    local ok, result, err = pcall(rex.call, method, args)
    if not ok then error(result, 0) end
    if not result then error(err, 0) end
    return true
  end
end

local function nav_action(name, title, direction)
  rex.action{
    name  = name,
    title = title,
    repeats = true,
    run   = nav_or_nvim(direction),
  }
end

nav_action("nav_left_or_nvim", "Navigate left or hand the key to Neovim", "left")
nav_action("nav_down_or_nvim", "Navigate down or hand the key to Neovim", "down")
nav_action("nav_up_or_nvim", "Navigate up or hand the key to Neovim", "up")
nav_action("nav_right_or_nvim", "Navigate right or hand the key to Neovim", "right")

rex.bind("ctrl+h", "nav_left_or_nvim")
rex.bind("ctrl+j", "nav_down_or_nvim")
rex.bind("ctrl+k", "nav_up_or_nvim")
rex.bind("ctrl+l", "nav_right_or_nvim")

-- Rex.app ships option/alt+hjkl and option/alt+arrow pane-focus defaults.
-- Rebinding those keys to forward leaves them to the terminal: with Ghostty's
-- macos-option-as-alt=left they reach Neovim's mini.move instead of moving a
-- Rex pane. Binding (rather than rex.unbind) keeps keymap diagnostics empty.
rex.bind("alt+h", "client.key.forward")
rex.bind("alt+j", "client.key.forward")
rex.bind("alt+k", "client.key.forward")
rex.bind("alt+l", "client.key.forward")
rex.bind("alt+left", "client.key.forward")
rex.bind("alt+down", "client.key.forward")
rex.bind("alt+up", "client.key.forward")
rex.bind("alt+right", "client.key.forward")

-- Other Rex.app defaults that duplicate custom binds above. Forward them so
-- each action has one live key: pane focus (alt+cmd+arrows, cmd+[ / cmd+]),
-- tab focus (ctrl+tab, ctrl+shift+tab, shift+cmd+[ / ]), pane move and split
-- (alt+shift+cmd+arrows, shift+cmd+arrows, cmd+enter), find next/previous
-- (cmd+g, shift+cmd+g -> search mode n/p). cmd+k (session.switch) and
-- shift+cmd+p (command palette) are deliberately kept: both are Rex's own
-- pickers, and the explicit decision was to retain them.
rex.bind("alt+cmd+left", "client.key.forward")
rex.bind("alt+cmd+right", "client.key.forward")
rex.bind("alt+cmd+up", "client.key.forward")
rex.bind("alt+cmd+down", "client.key.forward")
rex.bind("cmd+[", "client.key.forward")
rex.bind("cmd+]", "client.key.forward")
rex.bind("ctrl+tab", "client.key.forward")
rex.bind("ctrl+shift+tab", "client.key.forward")
rex.bind("shift+cmd+[", "client.key.forward")
rex.bind("shift+cmd+]", "client.key.forward")
rex.bind("alt+shift+cmd+left", "client.key.forward")
rex.bind("alt+shift+cmd+right", "client.key.forward")
rex.bind("alt+shift+cmd+up", "client.key.forward")
rex.bind("alt+shift+cmd+down", "client.key.forward")
rex.bind("shift+cmd+left", "client.key.forward")
rex.bind("shift+cmd+right", "client.key.forward")
rex.bind("shift+cmd+up", "client.key.forward")
rex.bind("shift+cmd+down", "client.key.forward")
rex.bind("cmd+enter", "client.key.forward")
rex.bind("cmd+g", "client.key.forward")
rex.bind("shift+cmd+g", "client.key.forward")
-- Keep the built-in command palette working; ctrl+w>p remains an extra way in.
rex.bind("shift+cmd+p", "client.palette.toggle")

-- ---------------------------------------------------------------------------
-- Zellij — ~/.config/zellij/config.kdl
-- keybinds does NOT use clear-defaults=true, so Zellij's own defaults stay in
-- effect there; only the file's explicit bindings are migrated here.
-- ---------------------------------------------------------------------------

-- locked
rex.bind("locked/ctrl+g", "client.mode.exit")

-- resize (config.kdl:23-31); the four arrow lines are the same bindings Herdr
-- declares for its resize mode, so they are written once here.
rex.bind("resize/ctrl+n", "client.mode.exit")
rex.bind("resize/h", "pane.resize", { direction = "left" })
rex.bind("resize/left", "pane.resize", { direction = "left" })
rex.bind("resize/j", "pane.resize", { direction = "down" })
rex.bind("resize/down", "pane.resize", { direction = "down" })
rex.bind("resize/k", "pane.resize", { direction = "up" })
rex.bind("resize/up", "pane.resize", { direction = "up" })
rex.bind("resize/l", "pane.resize", { direction = "right" })
rex.bind("resize/right", "pane.resize", { direction = "right" })
rex.bind("resize/shift+h", "pane.resize", { amount = -1, direction = "left" })
rex.bind("resize/shift+j", "pane.resize", { amount = -1, direction = "down" })
rex.bind("resize/shift+k", "pane.resize", { amount = -1, direction = "up" })
rex.bind("resize/shift+l", "pane.resize", { amount = -1, direction = "right" })

-- pane
-- Ctrl+p is never a Rex key; pass it through in every mode.
rex.bind("pane/ctrl+p", "client.key.forward")
rex.bind("pane/h", "pane.focus", { direction = "left" })
rex.bind("pane/left", "pane.focus", { direction = "left" })
rex.bind("pane/l", "pane.focus", { direction = "right" })
rex.bind("pane/right", "pane.focus", { direction = "right" })
rex.bind("pane/j", "pane.focus", { direction = "down" })
rex.bind("pane/down", "pane.focus", { direction = "down" })
rex.bind("pane/k", "pane.focus", { direction = "up" })
rex.bind("pane/up", "pane.focus", { direction = "up" })
rex.bind("pane/n", "then_normal", { action = "pane.split", args = { direction = "auto" } })
rex.bind("pane/d", "then_normal", { action = "pane.split", args = { direction = "down" } })
rex.bind("pane/r", "then_normal", { action = "pane.split", args = { direction = "right" } })
rex.bind("pane/x", "then_normal", { action = "pane.close" })
rex.bind("pane/f", "then_normal", { action = "pane.zoom" })
rex.bind("pane/c", "pane.rename")

-- move — plain h/j/k/l move panes; ctrl+h/j/k/l keep tmux navigation.
-- Enter and Esc still leave the mode (see the shared exits below).
rex.bind("move/ctrl+h", "nav_left_or_nvim")
rex.bind("move/ctrl+j", "nav_down_or_nvim")
rex.bind("move/ctrl+k", "nav_up_or_nvim")
rex.bind("move/ctrl+l", "nav_right_or_nvim")
rex.bind("move/h", "pane.move", { direction = "left" })
rex.bind("move/left", "pane.move", { direction = "left" })
rex.bind("move/j", "pane.move", { direction = "down" })
rex.bind("move/down", "pane.move", { direction = "down" })
rex.bind("move/k", "pane.move", { direction = "up" })
rex.bind("move/up", "pane.move", { direction = "up" })
rex.bind("move/l", "pane.move", { direction = "right" })
rex.bind("move/right", "pane.move", { direction = "right" })

-- tab
rex.bind("tab/ctrl+t", "client.mode.exit")
rex.bind("tab/r", "client.tab.rename")
rex.bind("tab/h", "client.tab.previous")
rex.bind("tab/left", "client.tab.previous")
rex.bind("tab/up", "client.tab.previous")
rex.bind("tab/k", "client.tab.previous")
rex.bind("tab/l", "client.tab.next")
rex.bind("tab/right", "client.tab.next")
rex.bind("tab/down", "client.tab.next")
rex.bind("tab/j", "client.tab.next")
rex.bind("tab/n", "then_normal", { action = "client.tab.new" })
rex.bind("tab/x", "then_normal", { action = "client.tab.close" })
rex.bind("tab/1", "then_normal", { action = "client.tab.goto", args = { index = 1 } })
rex.bind("tab/2", "then_normal", { action = "client.tab.goto", args = { index = 2 } })
rex.bind("tab/3", "then_normal", { action = "client.tab.goto", args = { index = 3 } })
rex.bind("tab/4", "then_normal", { action = "client.tab.goto", args = { index = 4 } })
rex.bind("tab/5", "then_normal", { action = "client.tab.goto", args = { index = 5 } })
rex.bind("tab/6", "then_normal", { action = "client.tab.goto", args = { index = 6 } })
rex.bind("tab/7", "then_normal", { action = "client.tab.goto", args = { index = 7 } })
rex.bind("tab/8", "then_normal", { action = "client.tab.goto", args = { index = 8 } })
rex.bind("tab/9", "then_normal", { action = "client.tab.goto", args = { index = 9 } })

-- scroll / search
rex.bind("scroll/ctrl+s", "client.mode.exit")
rex.bind("search/n", "client.find.next")
rex.bind("search/p", "client.find.previous")

-- entersearch
rex.bind("entersearch/ctrl+c", "client.mode.enter", { name = "scroll" })
rex.bind("entersearch/esc", "client.mode.enter", { name = "scroll" })
rex.bind("entersearch/enter", "client.mode.enter", { name = "search" })

-- renametab / renamepane
rex.bind("renametab/ctrl+c", "client.mode.exit")
rex.bind("renamepane/ctrl+c", "client.mode.exit")

-- session
rex.bind("session/ctrl+o", "client.mode.exit")
rex.bind("session/ctrl+s", "client.mode.enter", { name = "scroll" })

-- tmux
rex.bind("tmux/[", "client.mode.enter", { name = "scroll" })
rex.bind("tmux/shift+'", "then_normal", { action = "pane.split", args = { direction = "down" } })
rex.bind("tmux/shift+5", "then_normal", { action = "pane.split", args = { direction = "right" } })
rex.bind("tmux/z", "then_normal", { action = "pane.zoom" })
rex.bind("tmux/c", "then_normal", { action = "client.tab.new" })
rex.bind("tmux/,", "client.mode.enter", { name = "renametab" })
rex.bind("tmux/p", "then_normal", { action = "client.tab.previous" })
rex.bind("tmux/n", "then_normal", { action = "client.tab.next" })
rex.bind("tmux/left", "then_normal", { action = "pane.focus", args = { direction = "left" } })
rex.bind("tmux/right", "then_normal", { action = "pane.focus", args = { direction = "right" } })
rex.bind("tmux/down", "then_normal", { action = "pane.focus", args = { direction = "down" } })
rex.bind("tmux/up", "then_normal", { action = "pane.focus", args = { direction = "up" } })
rex.bind("tmux/h", "then_normal", { action = "pane.focus", args = { direction = "left" } })
rex.bind("tmux/l", "then_normal", { action = "pane.focus", args = { direction = "right" } })
rex.bind("tmux/j", "then_normal", { action = "pane.focus", args = { direction = "down" } })
rex.bind("tmux/k", "then_normal", { action = "pane.focus", args = { direction = "up" } })
rex.bind("tmux/o", "pane.focus_next")
rex.bind("tmux/x", "then_normal", { action = "pane.close" })

-- shared_except "locked" — every mode except locked, plus normal (plain keys)
-- Ctrl g: enter locked
rex.bind("ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("resize/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("pane/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("move/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("tab/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("scroll/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("search/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("entersearch/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("renametab/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("renamepane/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("session/ctrl+g", "client.mode.enter", { name = "locked" })
rex.bind("tmux/ctrl+g", "client.mode.enter", { name = "locked" })

-- Alt n: new pane
rex.bind("alt+n", "pane.split", { direction = "auto" })
rex.bind("resize/alt+n", "pane.split", { direction = "auto" })
rex.bind("pane/alt+n", "pane.split", { direction = "auto" })
rex.bind("move/alt+n", "pane.split", { direction = "auto" })
rex.bind("tab/alt+n", "pane.split", { direction = "auto" })
rex.bind("scroll/alt+n", "pane.split", { direction = "auto" })
rex.bind("search/alt+n", "pane.split", { direction = "auto" })
rex.bind("entersearch/alt+n", "pane.split", { direction = "auto" })
rex.bind("renametab/alt+n", "pane.split", { direction = "auto" })
rex.bind("renamepane/alt+n", "pane.split", { direction = "auto" })
rex.bind("session/alt+n", "pane.split", { direction = "auto" })
rex.bind("tmux/alt+n", "pane.split", { direction = "auto" })

-- Alt i / Alt o: move tab backward / forward
rex.bind("alt+i", "client.tab.move", { direction = "backward" })
rex.bind("resize/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("pane/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("move/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("tab/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("scroll/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("search/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("entersearch/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("renametab/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("renamepane/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("session/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("tmux/alt+i", "client.tab.move", { direction = "backward" })
rex.bind("alt+o", "client.tab.move", { direction = "forward" })
rex.bind("resize/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("pane/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("move/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("tab/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("scroll/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("search/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("entersearch/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("renametab/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("renamepane/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("session/alt+o", "client.tab.move", { direction = "forward" })
rex.bind("tmux/alt+o", "client.tab.move", { direction = "forward" })

-- Zellij's option/alt+hjkl and alt+arrow split navigation is intentionally
-- not written here: tmux's ctrl+hjkl is the only split navigation, above.

-- shared_except "normal" "locked" — Enter and Esc exit every other mode
rex.bind("pane/enter", "client.mode.exit")
rex.bind("pane/esc", "client.mode.exit")
rex.bind("move/enter", "client.mode.exit")
rex.bind("move/esc", "client.mode.exit")
rex.bind("tab/enter", "client.mode.exit")
rex.bind("tab/esc", "client.mode.exit")
rex.bind("scroll/enter", "client.mode.exit")
rex.bind("scroll/esc", "client.mode.exit")
rex.bind("search/enter", "client.mode.exit")
rex.bind("search/esc", "client.mode.exit")
rex.bind("renametab/enter", "client.mode.exit")
rex.bind("renametab/esc", "client.mode.exit")
rex.bind("renamepane/enter", "client.mode.exit")
rex.bind("renamepane/esc", "client.mode.exit")
rex.bind("session/enter", "client.mode.exit")
rex.bind("session/esc", "client.mode.exit")
rex.bind("tmux/enter", "client.mode.exit")
rex.bind("tmux/esc", "client.mode.exit")

-- Ctrl+p passes through in every mode; it is not a Rex key.
rex.bind("ctrl+p", "client.key.forward")
rex.bind("resize/ctrl+p", "client.key.forward")
rex.bind("move/ctrl+p", "client.key.forward")
rex.bind("tab/ctrl+p", "client.key.forward")
rex.bind("scroll/ctrl+p", "client.key.forward")
rex.bind("search/ctrl+p", "client.key.forward")
rex.bind("entersearch/ctrl+p", "client.key.forward")
rex.bind("renametab/ctrl+p", "client.key.forward")
rex.bind("renamepane/ctrl+p", "client.key.forward")
rex.bind("session/ctrl+p", "client.key.forward")
rex.bind("tmux/ctrl+p", "client.key.forward")

-- shared_except "resize" "locked" — Ctrl n enters resize mode
rex.bind("ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("pane/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("move/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("tab/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("scroll/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("search/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("entersearch/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("renametab/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("renamepane/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("session/ctrl+n", "client.mode.enter", { name = "resize" })
rex.bind("tmux/ctrl+n", "client.mode.enter", { name = "resize" })

-- shared_except "scroll" "locked" — Ctrl s enters scroll mode
rex.bind("ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("resize/ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("pane/ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("move/ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("tab/ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("search/ctrl+s", "client.mode.exit")
rex.bind("entersearch/ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("renametab/ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("renamepane/ctrl+s", "client.mode.enter", { name = "scroll" })
rex.bind("tmux/ctrl+s", "client.mode.enter", { name = "scroll" })

-- shared_except "session" "locked" — Ctrl o enters session mode
rex.bind("ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("resize/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("pane/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("move/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("tab/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("scroll/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("search/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("entersearch/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("renametab/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("renamepane/ctrl+o", "client.mode.enter", { name = "session" })
rex.bind("tmux/ctrl+o", "client.mode.enter", { name = "session" })

-- shared_except "tab" "locked" — Ctrl t enters tab mode
rex.bind("ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("resize/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("pane/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("move/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("scroll/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("search/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("entersearch/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("renametab/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("renamepane/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("session/ctrl+t", "client.mode.enter", { name = "tab" })
rex.bind("tmux/ctrl+t", "client.mode.enter", { name = "tab" })

-- shared_except "move" "locked" — Ctrl h enters move mode. The normal-mode
-- binding is omitted: ctrl+h there is tmux split navigation (see above).
rex.bind("resize/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("pane/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("tab/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("scroll/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("search/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("entersearch/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("renametab/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("renamepane/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("session/ctrl+h", "client.mode.enter", { name = "move" })
rex.bind("tmux/ctrl+h", "client.mode.enter", { name = "move" })

-- shared_except "tmux" "locked" — Ctrl b enters tmux mode
rex.bind("ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("resize/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("pane/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("move/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("tab/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("scroll/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("search/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("entersearch/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("renametab/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("renamepane/ctrl+b", "client.mode.enter", { name = "tmux" })
rex.bind("session/ctrl+b", "client.mode.enter", { name = "tmux" })

-- ---------------------------------------------------------------------------
-- Herdr — ~/.config/herdr/config.toml (prefix ctrl+a)
-- Conflict decision: tmux wins ctrl+a>1..5, >h, >v, >c, >r and >x, so Herdr's
-- lines for those keys are intentionally absent. Herdr's four resize arrow
-- bindings and resize Enter/Esc exits are already written in the shared and
-- Zellij sections above; each line appears only once.
-- ---------------------------------------------------------------------------
rex.bind("ctrl+a>[", "client.tab.previous")
rex.bind("ctrl+a>]", "client.tab.next")
rex.bind("ctrl+a>6", "client.tab.goto", { index = 6 })
rex.bind("ctrl+a>7", "client.tab.goto", { index = 7 })
rex.bind("ctrl+a>8", "client.tab.goto", { index = 8 })
rex.bind("ctrl+a>9", "client.tab.goto", { index = 9 })
rex.bind("ctrl+a>shift+x", "client.tab.close")
rex.bind("ctrl+a>shift+e", "client.tab.rename")
rex.bind("ctrl+a>z", "pane.zoom")
rex.bind("ctrl+a>left", "pane.focus", { direction = "left" })
rex.bind("ctrl+a>down", "pane.focus", { direction = "down" })
rex.bind("ctrl+a>up", "pane.focus", { direction = "up" })
rex.bind("ctrl+a>right", "pane.focus", { direction = "right" })
rex.bind("ctrl+a>shift+n", "session.new")
rex.bind("ctrl+a>shift+w", "session.rename")
rex.bind("ctrl+a>shift+d", "session.close")
rex.bind("ctrl+a>b", "client.sidebar.toggle")
rex.bind("ctrl+a>shift+r", "client.config.reload")
rex.bind("ctrl+a>s", "client.settings")

-- ---------------------------------------------------------------------------
-- Ghostty — ~/.config/ghostty/config
-- Ghostty's cmd keys are unbinds or two-key tmux text injections. The tmux
-- equivalents are already bound above, so Rex's built-in cmd defaults for
-- those keys are forwarded instead of allowed to fire. Its visual settings are
-- client settings in Rex, applied by "Apply Ghostty Visual Settings" from the
-- command palette (ctrl+a>g is now the git-clone popup). Rex has no exact
-- equivalent for background-opacity/background-blur, window-padding-balance,
-- maximize, confirm-close-surface, mouse-hide-while-typing, or a blank title.
-- ---------------------------------------------------------------------------
-- Ghostty: split defaults are unbound; the cmd digit mappings below represent
-- its subsequent ctrl+a>digit text injections, not raw terminal forwarding.
rex.bind("cmd+d", "client.key.forward")
rex.bind("cmd+shift+d", "client.key.forward")
rex.bind("cmd+1", "client.tab.goto", { index = 1 })
rex.bind("cmd+2", "client.tab.goto", { index = 2 })
rex.bind("cmd+3", "client.tab.goto", { index = 3 })
rex.bind("cmd+4", "client.tab.goto", { index = 4 })
rex.bind("cmd+5", "client.tab.goto", { index = 5 })
-- Translate the intended tmux action rather than forwarding the cmd key.
rex.bind("cmd+t", "client.tab.new")
rex.bind("cmd+w", "pane.close")
rex.bind("cmd+z", "pane.zoom")
rex.bind("cmd+l", "last_workspace")
rex.action{
  name  = "apply_ghostty_settings",
  title = "Apply Ghostty Visual Settings",
  run   = function()
    -- theme = dark:Catppuccin Mocha,light:Catppuccin Latte
    rex.client.queue("client.setting.interface.appearance.scheme", { value = "auto" })
    rex.client.queue("client.setting.themes.dark.palette", { value = "Catppuccin Mocha" })
    rex.client.queue("client.setting.themes.light.palette", { value = "Catppuccin Latte" })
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
}

-- ---------------------------------------------------------------------------
-- kitty — ~/.config/kitty/kitty.conf
-- All ten mappings send the two-key tmux prefix sequence, which has no Rex
-- counterpart, so this section intentionally contains no bindings.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- WezTerm — ~/.config/wezterm/wezterm.lua (leader ctrl+w)
-- ---------------------------------------------------------------------------
rex.bind("ctrl+w>p", "client.palette.toggle")
-- The leader starts a sequence, so pass it through when pressed twice.
rex.bind("ctrl+w>ctrl+w", "pane.send_key", { key = "ctrl+w" })

-- Native replacements for tmux/sesh popups and last-session navigation.
dofile(os.getenv("HOME") .. "/.config/rex/workspaces.lua").setup()
