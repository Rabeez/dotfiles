local scope = require("config.project_scope")
local spelling = require("config.spelling")
local M = {}

local severity_keys = {
  [vim.diagnostic.severity.ERROR] = "error",
  [vim.diagnostic.severity.WARN] = "warn",
  [vim.diagnostic.severity.INFO] = "info",
  [vim.diagnostic.severity.HINT] = "hint",
}

local function counts(bufnr)
  local root = scope.root()
  local result = { error = 0, warn = 0, info = 0, hint = 0 }
  local buffers = bufnr and { bufnr } or vim.api.nvim_list_bufs()
  for _, buf in ipairs(buffers) do
    -- Inspect membership once per buffer, not once per diagnostic. Hidden
    -- project buffers count too; stdlib, dependencies and special buffers don't.
    if
      vim.api.nvim_buf_is_valid(buf)
      and vim.bo[buf].buftype == ""
      and scope.contains(vim.api.nvim_buf_get_name(buf), root)
    then
      for severity, count in pairs(vim.diagnostic.count(buf)) do
        -- Spelling hints have their own statusline component.
        if severity == vim.diagnostic.severity.HINT then
          count = count - spelling.count(buf)
        end
        local key = severity_keys[severity]
        if key then
          result[key] = result[key] + count
        end
      end
    end
  end
  return result
end

function M.buffer_counts()
  return counts(vim.api.nvim_get_current_buf())
end

function M.project_counts()
  return counts()
end

-- Register as Trouble's named project_scope filter. A plain function (or
-- list filter) is replaced by `filter.buf=0`; named filters merge safely.
function M.is_project_item(item)
  if item.buf and (not vim.api.nvim_buf_is_valid(item.buf) or vim.bo[item.buf].buftype ~= "") then
    return false
  end
  return scope.contains(item.filename, scope.root())
end

return M
