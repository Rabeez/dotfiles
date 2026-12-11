local M = {}
local api = vim.api
local range = require("pi_workbench.range")

local function before(row, col, other_row, other_col)
  return row < other_row or (row == other_row and col < other_col)
end

---@param buf integer
---@param row integer Zero-based line.
---@param col integer Zero-based byte column.
---@return vim.Diagnostic[]
function M.at_cursor(buf, row, col)
  local line = api.nvim_buf_get_lines(buf, row, row + 1, true)[1]
  -- A Normal-mode diagnostic jump to end-of-line can put the caret on the last character.
  local at_line_end = col == #line or vim.str_utfindex(line:sub(col + 1), "utf-32") == 1
  local matches = {}
  for _, d in ipairs(vim.diagnostic.get(buf, { enabled = true })) do
    local er, ec = d.end_lnum or d.lnum, d.end_col or d.col
    if
      (row == d.lnum and (col == d.col or (d.col >= #line and at_line_end)))
      or (before(d.lnum, d.col, row, col) and before(row, col, er, ec))
    then
      matches[#matches + 1] = d
    end
  end
  return matches
end

---@param d vim.Diagnostic|PiWorkbenchDiagnostic
---@return string
function M.label(d)
  local severity = vim.diagnostic.severity[d.severity] or "Diagnostic"
  local details = table.concat({ d.source or "", d.code and tostring(d.code) or "" }, " ")
  return severity .. (details:match("%S") and (" · " .. vim.trim(details)) or "")
end

---@param d vim.Diagnostic|PiWorkbenchDiagnostic
function M.first_line(d)
  return d.message:match("^[^\r\n]*") or ""
end

---@param d vim.Diagnostic
---@return PiWorkbenchDiagnostic
function M.snapshot(d)
  return {
    message = d.message,
    severity = d.severity,
    source = d.source,
    code = d.code,
    start = { d.lnum, d.col },
    ["end"] = { d.end_lnum or d.lnum, d.end_col or d.col },
  }
end

---@param buf integer
---@param d PiWorkbenchDiagnostic
---@return PiWorkbenchRange?, string?
function M.target(buf, d)
  local first = d.start[1]
  local count = api.nvim_buf_line_count(buf)
  if first < 0 or first >= count then
    return nil, "Diagnostic is outside the buffer"
  end
  local last = d["end"][1]
  if last > first and d["end"][2] == 0 then
    last = last - 1 -- The end position is exclusive.
  end
  last = math.min(count - 1, math.max(first, last))
  local text = api.nvim_buf_get_lines(buf, last, last + 1, true)[1]
  return range.capture(buf, { first, 0 }, { last, #text }, true)
end

---@param buf integer
---@param first integer
---@param last integer
function M.surroundings(buf, first, last)
  local from = math.max(0, first - 5)
  return {
    filetype = vim.bo[buf].filetype,
    before = { start_line = from + 1, lines = api.nvim_buf_get_lines(buf, from, first, false) },
    after = { start_line = last + 2, lines = api.nvim_buf_get_lines(buf, last + 1, last + 6, false) },
  }
end

return M
