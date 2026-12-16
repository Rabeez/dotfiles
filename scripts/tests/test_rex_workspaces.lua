-- Run from the repository root: lua scripts/tests/test_rex_workspaces.lua
local current_process, records, session_rows, clients
rex = {
  call = function(method, args)
    if method == "client.list" then
      return { clients = clients or {} }
    elseif method == "session.attach_all" then
      return { sessions = {{ session_id = "s1", label = "project" }} }
    elseif method == "session.list_blocks" then
      return { blocks = {{
        block_id = "b1", label = "shell", placement = "placed", window_id = "w1",
      }} }
    elseif method == "com.superlogical.terminal.process" then
      return current_process
    elseif method == "com.superlogical.terminal.program_status" then
      return { records = args.session_id == "s1" and records or {} }
    end
    error("Unexpected method: " .. method)
  end,
}
local workspaces = assert(loadfile(".config/rex/workspaces.lua", "t", setmetatable({
  dofile = function(path)
    assert(path:match("/rex/saved%-projects%.lua$"))
    return dofile(".config/rex/saved-projects.lua")
  end,
}, { __index = _G })))()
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
clients = {
  { info = { kind = "app" }, principal = { pid = 12, transport = "unix" }, connection_state = "connected", session_ids = { "s1" } },
  { info = { kind = "app" }, principal = { pid = 13, transport = "unix" }, connection_state = "connected", session_ids = { "s2" } },
  { info = { kind = "cli" }, principal = { pid = 14, transport = "unix" }, connection_state = "connected", session_ids = { "s1" } },
}
assert(workspaces.attention_pids() == "12", "only local app clients attached to an affected session count")
records[1].state = "working"
assert(workspaces.attention_pids() == "", "working agents don't demand attention")
records[1].state = "error"
assert(workspaces.attention_pids() == "12", "errors demand attention")
records[1].state = "blocked"

current_process.ancestors = { current_process.foreground }
current_process.foreground = { pid = 11, name = "bash", path = "/bin/bash", cwd = "/project" }
assert(workspaces.agent_items()[1].detail == "pi · blocked (permission)",
  "An agent must remain discoverable while a tool is foreground")

current_process.ancestors = nil
assert(#workspaces.agent_items() == 0, "Sticky status must not resurrect an exited agent")
assert(workspaces.attention_pids() == "", "stale records must not badge a workspace")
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
    return { sessions = session_rows or {{ session_id = "s1", label = "project" }} }
  elseif method == "session.list_blocks" then
    return { blocks = {{ block_id = "b1", label = "shell", placement = "placed" }} }
  elseif method == "com.superlogical.terminal.process" then return current_process end
end
assert(workspaces.agent_items()[1].detail == "opencode", "Status lookup failures must be harmless")
-- The workspace picker must start at the invoking session, not the first
-- alphabetical label. Keep other rows stable and preserve their metadata.
session_rows = {
  { session_id = "alpha", label = "Alpha" },
  { session_id = "middle", label = "Middle" },
  { session_id = "zulu", label = "Zulu" },
}
local function ids(rows)
  local result = {}
  for _, row in ipairs(rows) do result[#result + 1] = row.id end
  return table.concat(result, ",")
end
local ctx = { session_id = "zulu", block_id = "b1" }
items = workspaces.session_items(ctx)
assert(ids(items) == "zulu,alpha,middle", "current session must be first; other ordering stays stable")
assert(items[1].title == "Zulu" and items[1].icon == "star")
assert(items[1].detail:match("^current · "), "retain current-session marker")
assert(ids(workspaces.session_items({ session_id = "middle" })) == "middle,alpha,zulu", "re-evaluate on every invocation")
assert(ids(workspaces.session_items({ session_id = "alpha" })) == "alpha,middle,zulu", "already-first session must not duplicate")
assert(ids(workspaces.session_items({ session_id = "missing" })) == "alpha,middle,zulu", "unknown session must not reorder rows")
assert(ids(workspaces.session_items(nil)) == "alpha,middle,zulu", "missing context must be harmless")

local actions, picked, queued, bindings = {}, nil, {}, {}
local selection
rex.action = function(action) actions[action.name] = action end
rex.bind = function(key, action) bindings[key] = action end
rex.ui = { pick = function(options) picked = options; return selection end }
rex.client = { queue = function(action, args) queued[#queued + 1] = { action = action, args = args } end }
workspaces.setup()
selection = "zulu"
actions.pick_workspace.run(ctx)
assert(picked, "picker was not opened")
assert(ids(picked.items) == "zulu,alpha,middle", "picker receives active-first order")
assert(queued[1].action == "session.select" and queued[1].args.session_id == "zulu")
selection = "alpha"
actions.pick_workspace.run(ctx)
assert(queued[2].args.session_id == "alpha", "other sessions must remain selectable")
selection = nil
actions.pick_workspace.run(ctx)
assert(#queued == 2, "cancelling must not switch sessions")
session_rows = {}
assert(#workspaces.session_items(ctx) == 0, "empty session list must be harmless")
-- A rewind history intentionally offers a third session on its next call.
-- Repeated toggles must never ask it for that next entry.
session_rows = {
  { session_id = "alpha", label = "Alpha" },
  { session_id = "middle", label = "Middle" },
  { session_id = "zulu", label = "Zulu" },
}
local original_routes = rex.call
local history, history_calls, create_count, agent_blocks = {}, 0, 0, nil
local last_created
rex.call = function(method, args)
  if method == "focus_history.reverse" then
    history_calls = history_calls + 1
    assert(args.not_session_id, "history seed must exclude the current session")
    return table.remove(history, 1) or { reversed = false }
  elseif method == "session.create" then
    last_created = args
    create_count = create_count + 1
    local id = "created-" .. create_count
    session_rows[#session_rows + 1] = { session_id = id, label = args.label }
    return { session_id = id }
  elseif method == "session.list_blocks" and agent_blocks then
    return { blocks = agent_blocks[args.session_id] or {} }
  elseif method == "session.focus_block" then
    return { block_id = args.block_id }
  end
  return original_routes(method, args)
end
local function toggle(session, client)
  local before = #queued
  local result = actions.last_workspace.run({ session_id = session, client_id = client or "toggle-client" })
  if result.reversed then
    assert(#queued == before + 1 and queued[#queued].action == "session.select")
    assert(queued[#queued].args.session_id == result.session_id)
  else
    assert(#queued == before, "a failed/no-op toggle must not select anything")
  end
  return result
end
history = {
  { reversed = true, session_id = "middle", window_id = "initial-window" },
  { reversed = true, session_id = "zulu", window_id = "older-third-window" },
}
assert(toggle("alpha").session_id == "middle")
assert(queued[#queued].args.window_id == "initial-window", "seed preserves history window")
for _, from in ipairs({ "middle", "alpha", "middle", "alpha", "middle", "alpha" }) do
  assert(toggle(from).session_id == (from == "alpha" and "middle" or "alpha"))
  assert(queued[#queued].args.window_id == nil, "warm toggle must not restore a stale/closed window")
end
assert(history_calls == 1 and #history == 1, "must pin A/B, not rewind into C")
assert(bindings["ctrl+a>shift+l"] == "last_workspace", "tmux alias must share the toggle action")

-- Each connected app client gets an independent pair.
assert(toggle("alpha", "second-client").session_id == "zulu")
assert(toggle("zulu", "second-client").session_id == "alpha")
assert(toggle("alpha").session_id == "middle")
assert(history_calls == 2, "clients must not replace each other's pair")

-- Configured workspace/project selections update the pair before toggling.
selection = "zulu"
actions.pick_workspace.run({ session_id = "alpha", client_id = "toggle-client" })
assert(toggle("zulu").session_id == "alpha")
assert(toggle("alpha").session_id == "zulu")
assert(history_calls == 2, "workspace picker should not need a history seed")
selection = "alpha"
actions.pick_workspace.run({ session_id = "alpha", client_id = "toggle-client" })
selection = nil
actions.pick_workspace.run({ session_id = "alpha", client_id = "toggle-client" })
assert(toggle("alpha").session_id == "zulu", "same-session selection/cancellation must not erase the pair")
rex.exec = function() return { ok = true, stdout = "", stderr = "" } end
selection = "middle"
actions.pick_workspace.run({ session_id = "alpha", client_id = "project-client" })
assert(toggle("middle", "project-client").session_id == "alpha")
assert(history_calls == 2, "workspace picker should update the pair")
rex.layout = { block = function(spec) return { block = spec } end }
local created = workspaces.open_project("/projects/new", nil, {
  new_session = true, ctx = { session_id = "alpha", client_id = "created-client" },
})
assert(toggle(created.session_id, "created-client").session_id == "alpha")
assert(history_calls == 2, "new projects should toggle to the originating session")

-- Exercise every configured picker/creator through its real action callback.
-- Chain new destinations so "previous" must become the immediate origin,
-- never an older member of this client's pair.
local input_values, project_path, executions = {}, nil, {}
rex.ui.input = function() return table.remove(input_values, 1) end
rex.exec = function(argv)
  executions[#executions + 1] = argv
  if argv[1] == "/bin/test" then return { ok = false, stdout = "", stderr = "" } end
  local output = argv[1] == "zoxide" and project_path and (project_path .. "\n") or ""
  return { ok = true, stdout = output, stderr = "" }
end
local flow_client = "picker-creator-chain"
local before_flows = history_calls
local function assert_pair(origin, destination)
  assert(toggle(destination, flow_client).session_id == origin, "creator/picker lost its originating session")
  assert(toggle(origin, flow_client).session_id == destination, "new pair must toggle in both directions")
  assert(history_calls == before_flows, "configured picker/creator must not reseed from rewind history")
end
agent_blocks = {
  zulu = { { block_id = "agent-zulu", label = "agent", placement = "placed", window_id = "agent-window" } },
}
selection = "agent-zulu"
actions.pick_agent.run({ session_id = "alpha", client_id = flow_client })
assert_pair("alpha", "zulu")
agent_blocks = nil

project_path = "/projects/from-project-picker"
selection = "path:" .. project_path
local picked_project = actions.pick_project.run({ session_id = "zulu", client_id = flow_client })
assert(picked_project.session_id and not picked_project.reused)
assert_pair("zulu", picked_project.session_id)

input_values = { "brand-new-project" }
local new_project = actions.new_project.run({ session_id = picked_project.session_id, client_id = flow_client })
assert(new_project.session_id and not new_project.reused)
assert_pair(picked_project.session_id, new_project.session_id)

input_values = { "https://example.com/test/cloned-project.git" }
local cloned = actions.git_clone_project.run({ session_id = new_project.session_id, client_id = flow_client })
assert(cloned.session_id and not cloned.reused)
assert_pair(new_project.session_id, cloned.session_id)
local terminal = last_created.initial_windows[1].layout.block
local probe = os.getenv("HOME") .. "/Programming/Probe"
assert(terminal.options.cwd == probe and terminal.options.shell == "none",
  "clone must run visibly in the new session before the destination exists")
local command = terminal.options.command
assert(command[1] == "/usr/bin/env" and command[2]:match("^PATH="))
assert(command[3] == "/bin/bash" and command[4] == os.getenv("HOME") .. "/.config/rex/clone-project.sh")
assert(command[5] == "https://example.com/test/cloned-project.git")
assert(command[6] == probe .. "/cloned-project" and #command == 6, "URLs must remain one argv value, not a shell string")
for _, argv in ipairs(executions) do
  assert(argv[2] ~= "clone", "Git clone must not block a hidden server-side rex.exec")
end

-- Same-session selections and cancellations must preserve the latest pair.
selection = cloned.session_id
actions.pick_workspace.run({ session_id = cloned.session_id, client_id = flow_client })
assert_pair(new_project.session_id, cloned.session_id)
selection, input_values = nil, {}
for _, name in ipairs({ "pick_project", "pick_agent", "new_project", "git_clone_project" }) do
  actions[name].run({ session_id = cloned.session_id, client_id = flow_client })
  assert_pair(new_project.session_id, cloned.session_id)
end

-- Direct reuse also records the correct origin without creating a session.
local before_reuse = create_count
current_process.foreground.cwd = "/projects/reused"
local reused = workspaces.open_project("/projects/reused", nil, {
  ctx = { session_id = "zulu", client_id = "reuse-client" },
})
assert(reused.reused and reused.session_id == "alpha" and create_count == before_reuse)
assert(toggle("alpha", "reuse-client").session_id == "zulu")
assert(history_calls == before_flows)
current_process.foreground.cwd = nil

-- Directory rows offer matching sessions first, not merely matching labels.
local saved_pick, saved_routes = rex.ui.pick, rex.call
local path = "/projects/Alpha/"
session_rows[#session_rows + 1] = { session_id = "duplicate", label = "Alpha_1" }
agent_blocks = {
  alpha = { { block_id = "wrong-dir", window_id = "alpha-window" } },
  middle = { { block_id = "match", window_id = "matching-window" } },
  duplicate = { { block_id = "match", window_id = "duplicate-window" } },
}
rex.call = function(method, args)
  if method == "com.superlogical.terminal.process" then
    return { foreground = { cwd = args.block_id == "match" and "/projects/Alpha" or "/other/Alpha" } }
  end
  return saved_routes(method, args)
end
local function choose_project(choice)
  local picks = 0
  rex.ui.pick = function(options)
    picks = picks + 1
    if picks == 1 then return "path:" .. path end
    assert(ids(options.items) == "switch:duplicate,switch:middle,new", "only matching sessions, current first")
    return choice
  end
  local result = actions.pick_project.run({ session_id = "duplicate", client_id = "confirm-client" })
  assert(picks == 2)
  return result
end
local before_prompt, before_select = create_count, #queued
assert(choose_project(nil) == nil and #queued == before_select and create_count == before_prompt)
assert(choose_project("switch:middle").reused and create_count == before_prompt)
assert(queued[#queued].args.window_id == "matching-window")
assert(choose_project("new").session_id and create_count == before_prompt + 1)
assert(last_created.label == "Alpha_2", "new session must use the next available suffix")
rex.ui.pick, rex.call, agent_blocks = saved_pick, saved_routes, nil

-- Saved definitions preserve startup commands; zoxide rows never run them.
local home = os.getenv("HOME")
local saved_exec = rex.exec
rex.exec = function(argv)
  if argv[1] == "/bin/test" then return { ok = argv[3] ~= home .. "/Downloads" } end
  assert(argv[1] == "zoxide", "Rex must not read Sesh at runtime")
  return { ok = true, stdout = home .. "/Pictures/Screenshots/\n/projects/other\n" }
end
local rows = workspaces.project_items()
assert(ids(rows) == "saved:2,saved:3,saved:4,saved:5,path:/projects/other")
selection = "saved:2"
assert(actions.pick_project.run({ session_id = "zulu" }).session_id)
assert(last_created.label == "Screenshots")
local saved_terminal = last_created.initial_windows[1].layout.block.options
assert(saved_terminal.cwd == home .. "/Pictures/Screenshots" and saved_terminal.shell == "none")
assert(saved_terminal.command[1] == "/bin/zsh" and saved_terminal.command[2] == "-ilc")
assert(saved_terminal.command[5] == "YAZI_CONFIG_HOME=~/.config/yazi-screenshots yazi")
selection = "saved:4"
assert(actions.pick_project.run({ session_id = "zulu" }).session_id)
assert(last_created.label == "Obsidian Main Vault")
assert(not last_created.initial_windows[1].layout.block.options.command)
selection = "path:/projects/other"
assert(actions.pick_project.run({ session_id = "zulu" }).session_id)
assert(last_created.label == "other" and not last_created.initial_windows[1].layout.block.options.command)
rex.exec = saved_exec

-- Reproduce the sidebar click after a warm toggle: Alpha -> Middle, then
-- click a tab in Zulu. Rex's focus rewind can report the older Alpha, but
-- Middle was actually visible immediately before the click.
history = { { reversed = true, session_id = "middle" } }
assert(toggle("alpha", "native-client").session_id == "middle")
local before_click = history_calls
history = { { reversed = true, session_id = "alpha", window_id = "stale-alpha-tab" } }
assert(toggle("zulu", "native-client").session_id == "middle",
  "a click in a third session must pair it with the last shown session, not rewind into an older one")
assert(queued[#queued].args.window_id == nil, "a click must not force an old history tab")
assert(toggle("middle", "native-client").session_id == "zulu")
assert(toggle("zulu", "native-client").session_id == "middle")
assert(history_calls == before_click, "a warm toggle must not reseed on a sidebar click")

-- A native tab click can also go back to one of the pair: it should toggle
-- to the other session and keep the tab that was actually clicked.
assert(toggle("zulu", "native-client").session_id == "middle")
assert(toggle("middle", "native-client").session_id == "zulu")
assert(queued[#queued].args.window_id == nil)
assert(history_calls == before_click)

-- Closed sessions cannot remain a cached toggle target.
session_rows = { { session_id = "alpha", label = "Alpha" }, { session_id = "zulu", label = "Zulu" } }
history = { { reversed = true, session_id = "zulu" } }
assert(toggle("alpha", "project-client").session_id == "zulu")
local after_closed = history_calls
assert(toggle("zulu", "project-client").session_id == "alpha")
assert(history_calls == after_closed)
session_rows = { { session_id = "alpha", label = "Alpha" } }
assert(not toggle("alpha", "project-client").reversed)
assert(history_calls == after_closed, "one remaining session must not touch history")
assert(not actions.last_workspace.run({}).reversed)
assert(not actions.last_workspace.run(nil).reversed)
session_rows[#session_rows + 1] = { session_id = "zulu", label = "Zulu" }
for _, response in ipairs({
  { reversed = false },
  { reversed = true, session_id = "deleted" },
  { reversed = true, session_id = "alpha" },
}) do
  history = { response }
  assert(not toggle("alpha", "invalid-history-client").reversed)
end
print("Rex workspace tests passed: agent discovery, active-first picker, stable per-client last-session toggle")
