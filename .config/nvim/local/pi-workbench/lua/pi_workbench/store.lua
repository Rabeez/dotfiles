local M = {}
local uv = vim.uv
local context = require("pi_workbench.context")
local contract = require("pi_workbench.contract")

function M.now()
  return tostring(os.date("!%Y-%m-%dT%H:%M:%SZ"))
end

---@return integer
function M.timestamp_us()
  local seconds, micros = uv.gettimeofday()
  return (seconds or os.time()) * 1000000 + (micros or 0)
end

function M.id()
  return vim.fn.sha256(tostring(uv.hrtime()) .. ":" .. vim.fn.getpid() .. ":" .. tostring({})):sub(1, 24)
end

function M.dir(base, root)
  return base .. "/" .. vim.fn.sha256(root)
end

local function mkdir(path)
  vim.fn.mkdir(path, "p", "0700")
end

function M.read(path)
  local data = context.read(path, 4 * 1024 * 1024)
  if data then
    local ok, decoded = pcall(vim.json.decode, data)
    if ok and type(decoded) == "table" then
      return decoded
    end
  end
end

-- One atomically replaced record per request, so independent editors do not
-- read/modify/write the same history file.
function M.write(path, value)
  local ok, err = pcall(mkdir, vim.fs.dirname(path))
  if not ok then
    return nil, tostring(err)
  end
  local encoded, data = pcall(vim.json.encode, value)
  if not encoded then
    return nil, tostring(data)
  end
  local temp = path .. "." .. M.id() .. ".tmp"
  local fd, open_err = uv.fs_open(temp, "wx", tonumber("600", 8))
  if not fd then
    return nil, open_err
  end
  data = data .. "\n"
  local n, write_err = uv.fs_write(fd, data, 0)
  uv.fs_close(fd)
  if n == #data then
    local moved, move_err = uv.fs_rename(temp, path)
    if moved then
      return true
    end
    write_err = move_err
  end
  uv.fs_unlink(temp)
  return nil, write_err or "short state write"
end

---@param dir string
---@param root string
---@return PiWorkbenchRequest[]
function M.history(dir, root)
  local out = {}
  local scan = uv.fs_scandir(dir .. "/requests")
  if not scan then
    return out
  end
  while true do
    local name = uv.fs_scandir_next(scan)
    if not name then
      break
    end
    if name:match("^%x+%.json$") then
      local row = M.read(dir .. "/requests/" .. name)
      if row and row.root == root and type(row.id) == "string" and type(row.started) == "string" then
        out[#out + 1] = row
      end
    end
  end
  table.sort(out, function(a, b)
    if a.started ~= b.started then
      return a.started > b.started
    end
    if (a.started_us or 0) ~= (b.started_us or 0) then
      return (a.started_us or 0) > (b.started_us or 0)
    end
    return a.id > b.id
  end)
  return out
end

function M.lock(dir)
  local ok, err = pcall(mkdir, dir)
  if not ok then
    return nil, tostring(err)
  end
  local path = dir .. "/thread.lock"
  local fd, ferr = uv.fs_open(path, "wx", tonumber("600", 8))
  if not fd then
    return nil, "Thread already owned or state unavailable: " .. path .. " (" .. tostring(ferr) .. ")"
  end
  uv.fs_write(fd, tostring(vim.fn.getpid()) .. "\n", 0)
  uv.fs_close(fd)
  return function()
    uv.fs_unlink(path)
  end
end

local function each_line(file, visit)
  local stream = io.open(file, "rb")
  if not stream then
    return
  end
  local result
  for line in stream:lines() do
    local stop, value = visit(line)
    if stop then
      result = value
      break
    end
  end
  stream:close()
  return result
end

---@param thread PiWorkbenchThread?
---@param root string
---@return boolean?
function M.exact_thread(thread, root)
  if
    not thread
    or thread.root ~= root
    or type(thread.id) ~= "string"
    or not thread.id:match("^[%x%-]+$")
    or type(thread.file) ~= "string"
  then
    return
  end
  local stat = uv.fs_stat(thread.file)
  if not stat or stat.type ~= "file" then
    return
  end
  return each_line(thread.file, function(line)
    local ok, header = pcall(vim.json.decode, line)
    return true,
      ok
          and type(header) == "table"
          and header.type == "session"
          and header.id == thread.id
          and type(header.cwd) == "string"
          and uv.fs_realpath(header.cwd) == root
        or nil
  end)
end

---@param thread PiWorkbenchThread
---@param req PiWorkbenchRequest
---@return string? answer
---@return string? instruction
function M.native_answer(thread, req)
  if not M.exact_thread(thread, req.root) then
    return
  end
  local found, instruction = false, nil
  local answer = each_line(thread.file, function(line)
    local ok, entry = pcall(vim.json.decode, line)
    local msg = ok and type(entry) == "table" and entry.message
    if type(msg) ~= "table" then
      return false
    end
    if msg.role == "user" then
      if found then
        return true
      end
      local content = msg.content
      if type(content) == "table" then
        local first = content[1]
        content = type(first) == "table" and first.text or nil
      end
      -- Previously recorded native Pi turns retain their original marker.
      found = type(content) == "string"
        and (
          vim.startswith(content, contract.request_header(req.id))
          or vim.startswith(content, "Agent Workbench · request " .. req.id .. "\n")
        )
      if found and type(content) == "string" then
        local packet = content:match("\n\n([^\n]+)")
        local parsed, input = pcall(vim.json.decode, packet or "")
        if parsed and type(input) == "table" and type(input.instruction) == "string" then
          instruction = input.instruction
        end
      end
    elseif
      found
      and msg.role == "assistant"
      and msg.stopReason == "stop"
      and (not req.assistant_timestamp or msg.timestamp == req.assistant_timestamp)
    then
      return true, require("pi_workbench.pi").assistant_text(msg)
    end
    return false
  end)
  return answer, instruction
end

return M
