-- Native Rex UI for the tmux/sesh workflows. No terminal popup or tmux needed.
local M = {}
local home = os.getenv("HOME")

-- A last-session toggle is a two-slot register, not an undo-history cursor.
-- Keep each app client independent; a config reload seeds from history again.
-- Configured pickers record selections. Rex has no UI-selection event, so a
-- native visit-and-return entirely between these actions isn't observable.
local session_pairs = {}

local function checked(result, err)
  if result == nil then error(err or "Rex returned no result", 0) end
  return result
end

local function call(method, args)
  return checked(rex.call(method, args or {}))
end

local function process(session_id, block_id)
  return rex.call("com.superlogical.terminal.process", {
    session_id = session_id, block_id = block_id, args = {},
  })
end

local function cwd_of(proc)
  if not proc then return nil end
  return (proc.foreground and proc.foreground.cwd)
    or (proc.child and proc.child.cwd)
end

local function short(path)
  if not path then return "" end
  if path:sub(1, #home) == home then return "~" .. path:sub(#home + 1) end
  return path
end

local PATH_ENV = { PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" }

local function exec_lines(argv, env)
  local result = checked(rex.exec(argv, { env = env or PATH_ENV }))
  if not result.ok then error(result.stderr, 0) end
  local lines = {}
  for line in result.stdout:gmatch("[^\r\n]+") do
    lines[#lines + 1] = line
  end
  return lines
end

local function agent_of(proc)
  local function identify(p)
    if not p then return nil end
    -- Node's executable path hides Pi; Rex reports its invocation as argv0.
    for _, field in ipairs({ "argv0", "script", "invoked_path", "path", "name" }) do
      local value = (p[field] or ""):lower()
      local base = value:match("([^/]+)$")
      if base == "pi" or value:find("/pi-coding-agent/", 1, true) then return "pi" end
      for _, agent in ipairs({ "opencode", "claude", "codex" }) do
        if base == agent then return agent end
      end
    end
  end
  if not proc then return nil end
  local agent = identify(proc.foreground)
  if agent then return agent end
  -- A tool subprocess can temporarily be foreground while its agent waits.
  for _, ancestor in ipairs(proc.ancestors or {}) do
    agent = identify(ancestor)
    if agent then return agent end
  end
end

local function program_records(session_id, block_id)
  local ok, result = pcall(rex.call, "com.superlogical.terminal.program_status", {
    session_id = session_id, block_id = block_id, args = {},
  })
  return ok and result and result.records or {}
end

local function agent_status(records, agent, proc)
  local live = {}
  if proc.foreground then live[proc.foreground.pid] = proc.foreground.name end
  for _, p in ipairs(proc.ancestors or {}) do live[p.pid] = p.name end
  for _, record in ipairs(records) do
    -- Ignore child tasks and sticky completion reports from exited processes.
    local owner = record.owner
    if not record.id and (record.app or record.effective_app) == agent
      and (not owner or live[owner.pid] == owner.name) then
      return record
    end
  end
end

local function agent_title(session_id, block_id, proc)
  local ok, result = pcall(rex.call, "com.superlogical.terminal.title", {
    session_id = session_id, block_id = block_id, args = {},
  })
  if not ok or not result or not result.owner or result.title == "" then return nil end
  local function owns(p)
    return p and p.pid == result.owner.pid and p.name == result.owner.name
  end
  if owns(proc.foreground) then return result.title end
  for _, p in ipairs(proc.ancestors or {}) do
    if owns(p) then return result.title end
  end
end

-- Rex has no public "show notice" call in this version; raising an action
-- error is what renders its native in-app notice banner. Keep the text short
-- so the banner's summary stays readable.
local function notify_error(message)
  error(message, 0)
end

function M.sessions()
  -- Cross-session reads need this connection's subscription, not just IDs.
  return call("session.attach_all", { event_scope = "session" }).sessions or {}
end

function M.blocks(session_id)
  return call("session.list_blocks", { session_id = session_id }).blocks or {}
end

-- Map live blocked/error agents to local Rex app processes, not CLI clients.
-- Rex exposes session attachments per client, not per native macOS window.
function M.attention_pids()
  local clients = call("client.list").clients or {}
  local checked_sessions, pids = {}, {}
  local attached = false
  for _, client in ipairs(clients) do
    local info, principal = client.info, client.principal
    local pid = principal and principal.pid
    if info and info.kind == "app" and pid and principal.transport == "unix"
      and client.connection_state == "connected" then
      for _, session_id in ipairs(client.session_ids or {}) do
        if checked_sessions[session_id] == nil then
          if not attached then
            M.sessions() -- Subscribe before making cross-session block queries.
            attached = true
          end
          checked_sessions[session_id] = false
          for _, block in ipairs(M.blocks(session_id)) do
            if block.placement == "placed" then
              local records = program_records(session_id, block.block_id)
              for _, record in ipairs(records) do
                if not record.id and (record.state == "blocked" or record.state == "error") then
                  local proc = process(session_id, block.block_id)
                  local agent = agent_of(proc)
                  local status = agent and agent_status(records, agent, proc)
                  checked_sessions[session_id] = not not (status and (status.state == "blocked" or status.state == "error"))
                  break
                end
              end
              if checked_sessions[session_id] then break end
            end
          end
        end
        if checked_sessions[session_id] then
          pids[pid] = true
          break
        end
      end
    end
  end
  local result = {}
  for pid in pairs(pids) do result[#result + 1] = pid end
  table.sort(result)
  return table.concat(result, ",")
end

function M.session_items(ctx)
  local items = {}
  local current = ctx and ctx.session_id
  for _, session in ipairs(M.sessions()) do
    local blocks = M.blocks(session.session_id)
    local dir, agent
    for _, block in ipairs(blocks) do
      local proc = process(session.session_id, block.block_id)
      dir = dir or cwd_of(proc)
      agent = agent or agent_of(proc)
    end
    local icon, detail = "terminal", #blocks .. " panes"
    if session.session_id == current then
      icon, detail = "star", "current · " .. detail
    elseif agent then
      icon, detail = "code", agent .. " · " .. detail
    end
    local item = {
      id = session.session_id, title = session.label,
      subtitle = short(dir), detail = detail, icon = icon,
    }
    -- The native picker initially selects its first row. Pin the invoking
    -- pane's session there, retaining the server's order for all other rows.
    if session.session_id == current then
      table.insert(items, 1, item)
    else
      items[#items + 1] = item
    end
  end
  return items
end

function M.project_items()
  local items, seen = {}, {}
  local function add(item)
    if #items >= 2000 then return end
    items[#items + 1] = item
  end

  -- Path rows come first so filtering a project name opens that directory
  -- even when a session with the same name already exists. Session rows
  -- remain available below for direct switching; ctrl+a>w is the main switcher.

  -- Named sesh.toml entries are the saved-session rows in sesh/gum pickers.
  local curated = exec_lines({ "python3", "-c", [[
import os, sys, tomllib
try:
    with open(os.path.expanduser("~/.config/sesh/sesh.toml"), "rb") as fh:
        data = tomllib.load(fh)
except Exception:
    sys.exit(0)
for s in data.get("session", []):
    path, name = s.get("path"), s.get("name")
    if not path or not name:
        continue
    p = os.path.abspath(os.path.expanduser(path))
    if os.path.isdir(p):
        print(f"curated\t{name}\t{p}")
]] })
  for _, line in ipairs(curated) do
    local label, path = line:match("^curated\t(.-)\t(.+)$")
    if label and path and not seen[path] then
      seen[path] = true
      add({
        id = "path:" .. path, title = label, subtitle = short(path),
        detail = "saved", icon = "star",
      })
    end
  end

  -- Everything else from zoxide is an ordinary directory: folder icon.
  for _, path in ipairs(exec_lines({ "zoxide", "query", "-l" })) do
    if not seen[path] then
      seen[path] = true
      add({
        id = "path:" .. path, title = path:match("([^/]+)/*$") or path,
        subtitle = short(path), detail = "directory", icon = "folder",
      })
    end
  end

  -- Open Rex sessions look like tmux sessions in the tmux picker.
  for _, session in ipairs(M.sessions()) do
    local blocks = M.blocks(session.session_id)
    local dir
    for _, block in ipairs(blocks) do
      dir = dir or cwd_of(process(session.session_id, block.block_id))
    end
    add({
      id = "session:" .. session.session_id, title = session.label,
      subtitle = short(dir), detail = "session", icon = "terminal",
    })
  end
  return items
end

function M.agent_items()
  local items = {}
  for _, session in ipairs(M.sessions()) do
    for _, block in ipairs(M.blocks(session.session_id)) do
      if block.placement == "placed" then
        local proc = process(session.session_id, block.block_id)
        local agent = agent_of(proc)
        if agent then
          local status = agent_status(program_records(session.session_id, block.block_id), agent, proc)
          local detail = agent
          if status then
            detail = detail .. " · " .. status.state
            if status.kind then detail = detail .. " (" .. status.kind .. ")" end
          end
          -- Pi's idle status intentionally omits its name, but its owned
          -- terminal title includes it. Keep idle conversations searchable.
          local title = (status and status.title)
            or agent_title(session.session_id, block.block_id, proc)
            or (status and status.msg)
          items[#items + 1] = {
            id = block.block_id, title = session.label .. " · " .. (title or block.label),
            subtitle = short(cwd_of(proc)), detail = detail, icon = "code",
            session_id = session.session_id, window_id = block.window_id,
          }
        end
      end
    end
  end
  return items
end

local function select_session(id, window_id, ctx)
  if ctx and ctx.client_id and ctx.session_id and ctx.session_id ~= id then
    session_pairs[ctx.client_id] = { ctx.session_id, id }
  end
  rex.client.queue("session.select", { session_id = id, window_id = window_id })
end

function M.last_workspace(ctx)
  if not (ctx and ctx.client_id and ctx.session_id) then return { reversed = false } end
  local alive, count = {}, 0
  for _, session in ipairs(M.sessions()) do
    alive[session.session_id] = true
    count = count + 1
  end
  local pair = session_pairs[ctx.client_id]
  local target
  if pair and alive[pair[1]] and alive[pair[2]] then
    if ctx.session_id == pair[1] then target = pair[2] end
    if ctx.session_id == pair[2] then target = pair[1] end
  end
  if target then
    -- Let the app restore that session normally, not an old history window
    -- that may have since been closed or superseded by another tab.
    select_session(target, nil, ctx)
    return { reversed = true, session_id = target }
  end

  session_pairs[ctx.client_id] = nil
  if count < 2 or not alive[ctx.session_id] then return { reversed = false } end
  -- Only seed a new pair from history: first use after reload, a closed pair
  -- member, or a session selected outside our configured picker actions.
  local result = call("focus_history.reverse", { not_session_id = ctx.session_id })
  if result.reversed and result.session_id ~= ctx.session_id and alive[result.session_id] then
    select_session(result.session_id, result.window_id, ctx)
    return result
  end
  return { reversed = false }
end

function M.open_project(path, label, opts)
  -- Session labels always come from the directory name, matching the tmux
  -- picker's basename-based naming.
  local base = path:match("([^/]+)/*$") or label or path
  if not (opts and opts.new_session) then
    -- Reuse a session by actual directory, not a potentially ambiguous basename.
    for _, session in ipairs(M.sessions()) do
      for _, block in ipairs(M.blocks(session.session_id)) do
        if cwd_of(process(session.session_id, block.block_id)) == path then
          select_session(session.session_id, block.window_id, opts and opts.ctx)
          return { session_id = session.session_id, reused = true }
        end
      end
    end
  end
  local name = base
  if opts and opts.new_session then
    -- ctrl+a>f can open several sessions in the same directory. Give each a
    -- stable basename-derived label with an incrementing suffix.
    local used = {}
    for _, session in ipairs(M.sessions()) do used[session.label] = true end
    local n = 1
    while used[name] do
      name = base .. "_" .. n
      n = n + 1
    end
  end
  local terminal_options = { cwd = path }
  if opts and opts.command then
    -- A foreground command owns the new terminal, so progress and prompts
    -- appear immediately instead of being buffered in a server-side exec.
    terminal_options.cwd = opts.cwd or path
    terminal_options.shell = "none"
    terminal_options.command = opts.command
  end
  local created = call("session.create", {
    label = name,
    initial_windows = {{
      layout = rex.layout.block{
        flavor = "com.superlogical.terminal.shell", options = terminal_options,
      },
    }},
  })
  select_session(created.session_id, nil, opts and opts.ctx)
  return created
end

local function picker_items(items)
  -- Don't send our internal routing metadata to rex.ui.pick.
  local result = {}
  for _, item in ipairs(items) do
    result[#result + 1] = {
      id = item.id, title = item.title, subtitle = item.subtitle,
      detail = item.detail, icon = item.icon,
    }
  end
  return result
end

function M.setup()
  rex.action{
    name = "pick_workspace", title = "Switch Workspace",
    run = function(ctx)
      local id = rex.ui.pick{
        title = "Switch Workspace", placeholder = "Filter sessions",
        items = M.session_items(ctx),
      }
      if id then select_session(id, nil, ctx) end
    end,
  }
  rex.action{
    name = "pick_project", title = "Open Project",
    run = function(ctx)
      local id = rex.ui.pick{
        title = "Open Project", placeholder = "Filter sessions, saved sesh entries and zoxide projects",
        items = M.project_items(),
      }
      if not id then return end
      local session_id = id:match("^session:(.+)$")
      if session_id then
        select_session(session_id, nil, ctx)
        return { session_id = session_id, reused = true }
      end
      local path = id:match("^path:(.+)$")
      if path then return M.open_project(path, nil, { new_session = true, ctx = ctx }) end
    end,
  }
  rex.action{
    name = "pick_agent", title = "Switch Agent",
    run = function(ctx)
      local items = M.agent_items()
      local id = rex.ui.pick{
        title = "Switch Agent", placeholder = "Filter running agents",
        items = picker_items(items),
      }
      if not id then return end
      for _, item in ipairs(items) do
        if item.id == id then
          call("session.focus_block", { session_id = item.session_id, block_id = id })
          select_session(item.session_id, item.window_id, ctx)
          return
        end
      end
    end,
  }
  rex.action{
    name = "new_project", title = "New Project Workspace",
    run = function(ctx)
      local name = rex.ui.input{
        title = "New Project Workspace", placeholder = "Project name",
        confirm = "Create project",
      }
      if not name then return end
      -- Match the tmux source's ~/Programming/Probe/<name> layout safely.
      if not name:match("^[%w_.-]+$") or name == "." or name == ".." then
        notify_error("Use letters, numbers, dots, _ or - only for project names.")
      end
      local path = home .. "/Programming/Probe/" .. name
      if checked(rex.exec({ "/bin/test", "-e", path })).ok then
        notify_error(name .. " already exists in Probe. Choose another name.")
      end
      local mkdir = checked(rex.exec({ "/bin/mkdir", "-p", path }))
      if not mkdir.ok then error(mkdir.stderr, 0) end
      local git = checked(rex.exec({ "/usr/bin/git", "-C", path, "init" }))
      if not git.ok then error(git.stderr, 0) end
      return M.open_project(path, name, { ctx = ctx })
    end,
  }
  rex.action{
    name = "git_clone_project", title = "Git Clone into Probe",
    run = function(ctx)
      local url = rex.ui.input{
        title = "Git Clone Project", placeholder = "https://github.com/user/repo.git",
        confirm = "Clone and open",
      }
      if not url then return end
      url = url:match("^%s*(.-)%s*$")
      if url == "" or url:find("%s") then
        notify_error("Enter a clone URL without spaces.")
      end
      local name = (url:match("([^/]+)/*$") or ""):gsub("%.git$", "")
      if not name:match("^[%w_.-]+$") or name == "." or name == ".." then
        notify_error("Could not derive a safe directory name from that URL.")
      end
      local probe = home .. "/Programming/Probe"
      local path = probe .. "/" .. name
      if checked(rex.exec({ "/bin/test", "-e", path })).ok then
        notify_error(name .. " already exists in Probe. Choose a different repository.")
      end
      local mkdir = checked(rex.exec({ "/bin/mkdir", "-p", probe }))
      if not mkdir.ok then error(mkdir.stderr, 0) end
      -- Create/select first. The helper runs Git on the new terminal's PTY,
      -- reports native activity, then execs the user's shell in the repo (or
      -- the parent on failure). argv avoids shell interpolation of the URL.
      return M.open_project(path, name, {
        new_session = true, ctx = ctx, cwd = probe,
        command = {
          "/usr/bin/env", "PATH=" .. PATH_ENV.PATH,
          "/bin/bash", home .. "/.config/rex/clone-project.sh", url, path,
        },
      })
    end,
  }
  rex.action{
    name = "last_workspace", title = "Switch to Last Session",
    run = M.last_workspace,
  }
  rex.bind("ctrl+a>w", "pick_workspace")
  rex.bind("ctrl+a>f", "pick_project")
  rex.bind("ctrl+a>a", "pick_agent")
  rex.bind("ctrl+a>n", "new_project")
  rex.bind("ctrl+a>g", "git_clone_project")
  rex.bind("ctrl+a>shift+l", "last_workspace")
end

return M
