-- smart-splits v3 backend for Rex. Internal Vim movement stays in Vim; only
-- an editor edge delegates to Rex. Rex exports REX_BLOCK but not REX_SESSION,
-- so resolve the session from the block before calling session.focus_direction.
local M = { name = "rex", protocol_version = "3.0.0" }

local function rex_bin()
  local path = vim.fn.exepath("rex")
  if path ~= "" then return path end
  return vim.env.HOME
    .. "/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex"
end

local function call(args)
  return vim.system({ rex_bin(), unpack(args) }, { text = true }):wait(3000)
end

local function decode(result)
  if result.code ~= 0 then
    return nil, (result.stderr or "rex command failed")
  end
  local ok, value = pcall(vim.json.decode, result.stdout or "")
  if not ok then return nil, "invalid JSON from rex: " .. tostring(result.stdout) end
  return value
end

function M.detect()
  return vim.env.REX_BLOCK ~= nil
    and vim.env.REX_BLOCK ~= ""
    and not vim.env.TMUX
end

function M.move(direction, opts)
  if not M.detect() then return false end

  local resolved, err = decode(call({
    "api", "call", "target.resolve",
    vim.json.encode({
      kinds = { "session" },
      queries = { vim.env.REX_BLOCK },
    }),
  }))
  if not resolved then
    vim.notify("Rex split navigation: " .. err, vim.log.levels.ERROR)
    return false
  end

  local target = resolved.results and resolved.results[1] and resolved.results[1].target
  local session_id = target and target.session_id
  if not session_id then
    vim.notify("Rex split navigation: could not resolve REX_BLOCK to a session", vim.log.levels.ERROR)
    return false
  end

  opts = opts or {}
  local result, move_err = decode(call({
    "api", "call", "-s", session_id, "session.focus_direction",
    vim.json.encode({
      direction = direction,
      wrap = opts.at_edge ~= "stop",
    }),
  }))
  if not result then
    vim.notify("Rex split navigation: " .. move_err, vim.log.levels.ERROR)
    return false
  end
  return true
end

return M
