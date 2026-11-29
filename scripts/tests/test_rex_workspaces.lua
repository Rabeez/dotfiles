-- Run from the repository root: lua scripts/tests/test_rex_workspaces.lua
local current_process, records
rex = {
  call = function(method)
    if method == "session.attach_all" then
      return { sessions = {{ session_id = "s1", label = "project" }} }
    elseif method == "session.list_blocks" then
      return { blocks = {{
        block_id = "b1", label = "shell", placement = "placed", window_id = "w1",
      }} }
    elseif method == "com.superlogical.terminal.process" then
      return current_process
    elseif method == "com.superlogical.terminal.program_status" then
      return { records = records }
    end
    error("Unexpected method: " .. method)
  end,
}
local workspaces = dofile(".config/rex/workspaces.lua")
current_process = {
  foreground = { pid = 10, name = "node", argv0 = "pi", path = "/opt/node", cwd = "/project" },
}
records = {{ state = "idle", app = "pi", owner = { pid = 10, name = "node" } }}
local items = workspaces.agent_items()
assert(#items == 1, "Pi invoked through Node must be discoverable")
assert(items[1].detail == "pi · idle")
assert(items[1].window_id == "w1" and items[1].session_id == "s1")

records = {{
  state = "blocked", kind = "permission", app = "pi", msg = "Approve command?",
  owner = { pid = 10, name = "node" },
}}
items = workspaces.agent_items()
assert(items[1].detail == "pi · blocked (permission)")
assert(items[1].title == "project · Approve command?")

current_process.ancestors = { current_process.foreground }
current_process.foreground = { pid = 11, name = "bash", path = "/bin/bash", cwd = "/project" }
assert(workspaces.agent_items()[1].detail == "pi · blocked (permission)",
  "An agent must remain discoverable while a tool is foreground")

current_process.ancestors = nil
assert(#workspaces.agent_items() == 0, "Sticky status must not resurrect an exited agent")
current_process.foreground = { pid = 20, name = "opencode", path = "/opt/opencode" }
records = {
  { state = "done", app = "opencode", title = "Stale", owner = { pid = 19, name = "opencode" } },
  { id = "child", state = "working", app = "opencode", title = "Child task" },
}
items = workspaces.agent_items()
assert(items[1].detail == "opencode" and items[1].title == "project · shell",
  "Ignore stale owners and child task titles")
records = {{
  state = "working", app = "opencode", title = "Audit",
  owner = { pid = 20, name = "opencode" },
}}
assert(workspaces.agent_items()[1].title == "project · Audit")
local original_call = rex.call
rex.call = function(method)
  if method == "com.superlogical.terminal.title" then
    return { title = "Pi - named session", owner = { pid = 20, name = "opencode" } }
  end
  return original_call(method)
end
records = {{ state = "idle", app = "opencode", owner = { pid = 20, name = "opencode" } }}
assert(workspaces.agent_items()[1].title == "project · Pi - named session",
  "An idle agent's owned terminal title must remain searchable")
rex.call = function(method)
  if method == "com.superlogical.terminal.program_status" then error("Unavailable") end
  if method == "session.attach_all" then
    return { sessions = {{ session_id = "s1", label = "project" }} }
  elseif method == "session.list_blocks" then
    return { blocks = {{ block_id = "b1", label = "shell", placement = "placed" }} }
  elseif method == "com.superlogical.terminal.process" then return current_process end
end
assert(workspaces.agent_items()[1].detail == "opencode", "Status lookup failures must be harmless")
print("Rex workspace agent discovery tests passed")
