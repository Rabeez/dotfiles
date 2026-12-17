-- One MRU list shared by Rex actions and the local macOS selection observer.
-- SQLite serializes writes across the two Rex connections and survives reloads.
local M = {}
local state = (os.getenv("XDG_STATE_HOME") or os.getenv("HOME") .. "/.local/state") .. "/rex"
local order = "seen DESC, rowid DESC"
local now = "((julianday('now') - 2440587.5) * 86400.0)"

local function quote(id)
  assert(type(id) == "string" and not id:find("%c"), "Invalid Rex session ID")
  return "'" .. id:gsub("'", "''") .. "'"
end

local function exec(argv)
  local result, err = rex.exec(argv)
  if not result or not result.ok then
    error("Rex session history: " .. (err or result.stderr), 0)
  end
  return result.stdout
end

local function transaction(sql)
  exec({ "/bin/mkdir", "-p", state })
  return exec({ "/usr/bin/sqlite3", "-batch", "-bail", "-cmd", ".timeout 1500",
    state .. "/session-recency.sqlite3",
    "BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS recent (id TEXT UNIQUE NOT NULL, seen REAL NOT NULL); "
    .. sql .. " COMMIT;" })
end

local function promote(id, observed_at)
  local key = quote(id)
  local seen = observed_at and string.format("%.6f", observed_at) or now
  return ("INSERT OR REPLACE INTO recent (id, seen) SELECT %s, %s WHERE NOT EXISTS "
    .. "(SELECT 1 FROM recent WHERE id = %s AND seen > %s); "):format(key, seen, key, seen)
end

function M.selected(current, destination)
  if not current then return end
  local sql = promote(current)
  if destination and destination ~= current then sql = sql .. promote(destination) end
  transaction(sql)
end

function M.observed(id, observed_at)
  if id and type(observed_at) == "number" and observed_at > 0 and observed_at < 1e10 then
    transaction(promote(id, observed_at))
  end
end

function M.closed(id)
  transaction("DELETE FROM recent WHERE id = " .. quote(id) .. "; ")
end

function M.toggle(current, sessions)
  local keys, active = {}, false
  for _, session in ipairs(sessions) do
    keys[#keys + 1] = quote(session.session_id)
    if session.session_id == current then active = true end
  end
  if not active then return end
  -- Closing the active session removes the top entry. Reconcile against Rex
  -- as well: a CLI can close an inactive session or the listener can be offline.
  local prune = "DELETE FROM recent WHERE id NOT IN (" .. table.concat(keys, ",") .. "); "
  local output = transaction(prune .. promote(current)
    .. "CREATE TEMP TABLE target AS SELECT id FROM recent ORDER BY " .. order .. " LIMIT 1 OFFSET 1; "
    .. "INSERT OR REPLACE INTO recent (id, seen) SELECT id, " .. now .. " FROM target; SELECT id FROM target;")
  return output:match("[^\r\n]+")
end

return M
