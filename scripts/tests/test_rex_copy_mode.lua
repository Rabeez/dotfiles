-- Run from ~/dotfiles: lua scripts/tests/test_rex_copy_mode.lua
-- Native copy handling is client-local; this checks that our config does not
-- interpose a generic key table or leak it after y/Escape leaves native mode.
local bindings = {}
local actions = {}
local modes = {}
local mock = {
  match = { uuid = {} },
  set = function() end,
  bind = function(key, action, args) bindings[key] = { action = action, args = args } end,
  action = function(action) actions[action.name] = action end,
  mode = function(name, options) modes[name] = options end,
}
local environment = setmetatable({
  rex = mock,
  -- Workspaces have their own tests; don't import their global Rex API here.
  dofile = function(path)
    assert(path:match("/rex/workspaces%.lua$"), "unexpected config dependency: " .. path)
    return { setup = function() end }
  end,
}, { __index = _G })

assert(loadfile(".config/rex/init.lua", "t", environment))()

assert(bindings["ctrl+a>["].action == "pane.copy_mode.enter", "prefix must enter native copy mode directly")
assert(not modes.scroll, "no generic scroll mode/help popup")
assert(not actions.enter_copy_mode and not actions.exit_copy_mode, "no wrapper mode left active after native yank")
for key, binding in pairs(bindings) do
  assert(not key:match("^scroll/"), "obsolete generic copy binding: " .. key)
  assert(binding.action ~= "client.mode.enter", "copy entry must not open generic mode help")
end
-- Keys retain terminal behavior outside the client's native copy handling.
for _, key in ipairs({ "y", "v", "ctrl+v", "ctrl+u", "ctrl+d", "w", "b", "g", "shift+g", "pageup", "pagedown" }) do
  assert(bindings[key].action == "client.key.forward", "base terminal key changed: " .. key)
end
assert(bindings["cmd+l"].action == "last_workspace", "Cmd-L must use the same last-session toggle as the tmux alias")
assert(bindings["cmd+s"].action == "client.sidebar.toggle", "Cmd-S must toggle the sidebar")
assert(bindings["ctrl+s"].action == "client.key.forward", "Ctrl-S must reach Neovim")
assert(bindings["ctrl+alt+s"].action == "client.tab_style.toggle", "keep the separate toolbar shortcut")
assert(bindings["ctrl+h"].action == "nav_left_or_nvim", "Neovim pass-through must remain intact")
local selected
mock.call = function(method, args)
  assert(method == "session.view" and args.session_id == "current")
  return { active_window_id = "two", windows = {
    { window_id = "one" }, { window_id = "two" }, { window_id = "three" },
  } }
end
mock.client = { queue = function(method, args)
  assert(method == "session.select" and args.session_id == "current")
  selected = args.window_id
end }
local function step(key, active)
  local binding = bindings[key]
  selected = nil
  actions[binding.action].run({ session_id = "current", window_id = active }, binding.args)
  return selected
end
assert(step("cmd+[", nil) == "one")
assert(step("cmd+]", "two") == "three")
assert(step("cmd+[", "one") == nil and step("cmd+]", "three") == nil, "tab stepping must not wrap")
print("PASS Rex copy config and session-local tab bindings")
