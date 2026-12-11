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
assert(bindings["ctrl+s"].action == "client.tab_style.toggle", "toolbar shortcut must remain intact")
assert(bindings["ctrl+h"].action == "nav_left_or_nvim", "Neovim pass-through must remain intact")
print("PASS Rex copy config: direct native entry, no generic popup/mode, unrelated bindings preserved")
