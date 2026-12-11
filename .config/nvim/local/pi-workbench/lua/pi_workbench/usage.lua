local M = {}

---@class PiWorkbenchQuotaWindow
---@field label string
---@field usedPercent number
---@field limited? boolean
---@field detail? string

local function percent(n)
  if type(n) == "number" and n == n and n >= 0 and n < math.huge then
    return n
  end
end

function M.severity(metric, used, limited)
  if limited then
    return 2
  end
  used = percent(used) or -1
  local warn, err = 60, 75
  if metric == "quota" then
    warn, err = 80, 90
  end
  return used >= err and 2 or used >= warn and 1 or 0
end

function M.label(metric, used)
  local rounded = math.floor(used + 0.5)
  if M.severity(metric, rounded) ~= M.severity(metric, used) then
    rounded = math.floor(used)
  end
  return rounded .. "%"
end

---@return { notify: function, context: function, quota: function, forget_context: function, segments: function }
function M.new(notify)
  local contexts, quotas, levels, latest = {}, {}, {}, {}
  local function crossing(key, severity, text)
    local old = levels[key] or 0
    levels[key] = severity
    if severity > old then
      notify(text, severity == 2 and vim.log.levels.ERROR or vim.log.levels.WARN)
    end
  end
  return {
    notify = notify,
    context = function(root, key, usage, ephemeral)
      key = root .. "\n" .. key
      local previous = latest[root]
      if previous and previous ~= key and contexts[previous] and contexts[previous].ephemeral then
        contexts[previous], levels[previous] = nil, nil
      end
      local used = percent(type(usage) == "table" and usage.percent)
      latest[root] = key
      if not used then
        contexts[key] = { severity = 0, ephemeral = ephemeral }
        return
      end
      local severity = M.severity("context", used)
      local text = M.label("context", used)
      contexts[key] = { text = text .. " ctx", severity = severity, ephemeral = ephemeral }
      crossing(key, severity, text .. " of this session’s context window used (estimated)")
    end,
    forget_context = function(root, key)
      key = root .. "\n" .. key
      contexts[key], levels[key] = nil, nil
      if latest[root] == key then
        latest[root] = nil
      end
    end,
    quota = function(account, windows)
      if not account then
        return
      end
      quotas[account] = nil
      for _, win in ipairs(windows or {}) do
        local used = type(win) == "table" and percent(win.usedPercent) or nil
        if used and used <= 100 and type(win.label) == "string" and #win.label <= 64 and not win.label:find("%c") then
          local severity = M.severity("quota", used, win.limited == true)
          local text = M.label("quota", used) .. " quota used" .. (win.limited == true and " !" or "")
          local detail = type(win.detail) == "string" and win.detail:gsub("%c", " "):sub(1, 180) or nil
          crossing(
            "quota\n" .. account .. "\n" .. win.label,
            severity,
            "Quota · " .. (detail or (win.label .. ": " .. (100 - used) .. "% left"))
          )
          local current = quotas[account]
          if not current or severity > current.severity or (severity == current.severity and used > current.used) then
            quotas[account] =
              { text = text, severity = severity, used = used, detail = detail, limited = win.limited == true }
          end
        end
      end
    end,
    segments = function(root, account)
      return root and contexts[latest[root]], account and quotas[account]
    end,
  }
end

function M.cache_dir()
  return (vim.env.XDG_CACHE_HOME or (vim.env.HOME .. "/.cache")) .. "/pi-workbench/quota-v1"
end

---@param model PiModel
---@return PiWorkbenchQuotaWindow[]?
function M.pi_quota(model)
  local key = vim.fn.sha256(model.provider .. "\n" .. model.id)
  local value = require("pi_workbench.store").read(M.cache_dir() .. "/" .. key .. ".json")
  if
    not value
    or value.version ~= 1
    or value.provider ~= model.provider
    or value.model ~= model.id
    or type(value.observed) ~= "number"
    or type(value.windows) ~= "table"
    or #value.windows > 32
  then
    return
  end
  local age = os.time() - value.observed
  if age < -5 or age > 180 then
    return
  end
  return value.windows
end

return M
