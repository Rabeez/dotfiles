local M = {}
local api = vim.api
local ns = api.nvim_create_namespace("pi_workbench.range")

---@param buf integer
---@param a PiWorkbenchPosition
---@param b PiWorkbenchPosition
---@return string[]
local function text(buf, a, b)
  return api.nvim_buf_get_text(buf, a[1], a[2], b[1], b[2], {})
end

---@param buf integer
---@param a PiWorkbenchPosition
---@param b PiWorkbenchPosition
---@param linewise boolean
---@param insertion? boolean
---@return PiWorkbenchRange?, string?
function M.capture(buf, a, b, linewise, insertion)
  local original = text(buf, a, b)
  if not insertion and not linewise and table.concat(original, "\n") == "" then
    return nil, "Empty selection"
  end
  local target =
    { buf = buf, original = original, linewise = linewise, a = a, b = b, file = api.nvim_buf_get_name(buf) }
  target.insertion = insertion
  if insertion then
    target.guard = api.nvim_buf_get_lines(buf, a[1], a[1] + 1, true)[1]
  end
  local mark_opts = {
    end_row = not insertion and b[1] or nil,
    end_col = not insertion and b[2] or nil,
    right_gravity = true,
    invalidate = true,
    undo_restore = false,
  }
  if not insertion then
    mark_opts.end_right_gravity = false
  end
  target.mark = api.nvim_buf_set_extmark(buf, ns, a[1], a[2], mark_opts)
  api.nvim_buf_attach(buf, false, {
    on_reload = function()
      target.stale = "Buffer reloaded"
    end,
    on_detach = function()
      target.stale = "Buffer unloaded"
    end,
    -- Detect an actual touch even if the text is restored before validation.
    on_bytes = function(_, _, _, row, col, _, end_row, end_col, bytes, new_rows, new_col)
      if not target.mark or target.stale then
        return true
      end
      local function before(r, c, s, d)
        return r < s or (r == s and c < d)
      end
      local p = target.mark and api.nvim_buf_get_extmark_by_id(buf, ns, target.mark, { details = true })
      -- on_bytes runs before extmarks are spliced. Check the old span.
      if not p or #p == 0 or p[3].invalid then
        return
      end
      if insertion then
        local finish_col = end_row == 0 and col + end_col or end_col
        local same_line = row == p[1] and not (col == 0 and bytes == 0 and new_rows > 0 and new_col == 0)
        local consumes_line = bytes > 0
          and row < p[1]
          and (row + end_row > p[1] or (row + end_row == p[1] and finish_col > 0))
        if same_line or consumes_line then
          target.stale = "Insertion line was changed"
        end
        return
      end
      local er, ec = p[3].end_row, p[3].end_col
      if bytes > 0 then
        local last_col = end_row == 0 and col + end_col or end_col
        if before(row, col, er, ec) and before(p[1], p[2], row + end_row, last_col) then
          target.stale = "Selected text was changed"
        end
      elseif before(p[1], p[2], row, col) and before(row, col, er, ec) then
        target.stale = "Selected text was changed"
      end
    end,
  })
  return target
end

---@param track boolean
---@return PiWorkbenchRange?, string?
function M.cursor(track)
  local buf = api.nvim_get_current_buf()
  if vim.bo[buf].buftype ~= "" then
    return nil, "Use the cursor in a file buffer"
  end
  local cursor = api.nvim_win_get_cursor(0)
  local p = { cursor[1] - 1, cursor[2] }
  if track then
    return M.capture(buf, p, p, false, true)
  end
  return {
    buf = buf,
    original = { "" },
    linewise = false,
    a = p,
    b = p,
    file = api.nvim_buf_get_name(buf),
    insertion = true,
  }
end

---@param first integer One-based line.
---@param last integer One-based line.
---@param track boolean
---@return PiWorkbenchRange?, string?
function M.lines(first, last, track)
  local buf = api.nvim_get_current_buf()
  local a = { first - 1, 0 }
  local finish = api.nvim_buf_get_lines(buf, last - 1, last, true)[1]
  local b = { last - 1, #finish }
  if track then
    return M.capture(buf, a, b, true)
  end
  return { buf = buf, a = a, b = b, linewise = true, original = text(buf, a, b), file = api.nvim_buf_get_name(buf) }
end

---@param track boolean
---@return PiWorkbenchRange?, string?
function M.visual(track)
  local mode = vim.fn.mode()
  if mode ~= "v" and mode ~= "V" and mode ~= "\22" then
    return nil, "Select text first"
  end
  if mode == "\22" then
    return nil, "Block selections are not supported"
  end
  local buf = api.nvim_get_current_buf()
  local region = vim.fn.getregionpos(vim.fn.getpos("v"), vim.fn.getpos("."), { type = mode, eol = true })
  local first, last = region[1][1], region[#region][2]
  if first[4] ~= 0 or last[4] ~= 0 then
    return nil, "Virtual columns are not supported"
  end
  local a, b = { first[2] - 1, math.max(0, first[3] - 1) }, { last[2] - 1, 0 }
  local line = api.nvim_buf_get_lines(buf, b[1], b[1] + 1, true)[1]
  if mode == "V" or last[3] == 0 or last[3] > #line then
    b[2] = #line
    if mode == "v" and last[3] > #line and b[1] + 1 < api.nvim_buf_line_count(buf) then
      b = { b[1] + 1, 0 }
    end
  else
    -- One-based inclusive final byte equals the zero-based exclusive byte.
    b[2] = last[3]
  end
  if mode == "V" then
    a[2] = 0
  end
  if track then
    return M.capture(buf, a, b, mode == "V")
  end
  return {
    buf = buf,
    a = a,
    b = b,
    linewise = mode == "V",
    original = text(buf, a, b),
    file = api.nvim_buf_get_name(buf),
  }
end

---@param t PiWorkbenchRange
---@return PiWorkbenchPosition?, PiWorkbenchPosition?
function M.position(t)
  if not t.mark or not api.nvim_buf_is_loaded(t.buf) then
    return
  end
  local p = api.nvim_buf_get_extmark_by_id(t.buf, ns, t.mark, { details = true })
  if #p == 0 or p[3].invalid then
    return
  end
  return { p[1], p[2] }, { p[3].end_row or p[1], p[3].end_col or p[2] }
end

---@param t PiWorkbenchRange
---@return PiWorkbenchPosition?, PiWorkbenchPosition?, string?
function M.validate(t)
  if t.stale then
    return nil, nil, t.stale
  end
  local a, b = M.position(t)
  local function stale()
    t.stale = "Selection moved out of scope or changed"
    return nil, nil, t.stale
  end
  if not a or not b or api.nvim_buf_get_name(t.buf) ~= t.file then
    return stale()
  end
  if t.insertion and (a[2] ~= t.a[2] or api.nvim_buf_get_lines(t.buf, a[1], a[1] + 1, true)[1] ~= t.guard) then
    t.stale = "Insertion line was changed"
    return nil, nil, t.stale
  end
  local ok, current = pcall(text, t.buf, a, b)
  if not ok or not vim.deep_equal(current, t.original) then
    return stale()
  end
  if t.linewise and (a[2] ~= 0 or #api.nvim_buf_get_lines(t.buf, b[1], b[1] + 1, true)[1] ~= b[2]) then
    return stale()
  end
  if not vim.bo[t.buf].modifiable then
    return nil, nil, "Buffer is not modifiable"
  end
  return a, b
end

---@param t PiWorkbenchRange
---@param replacement string
---@return boolean?, any
function M.apply(t, replacement)
  local a, b, reason = M.validate(t)
  if not a or not b then
    return nil, reason
  end
  local lines = vim.split(replacement, "\n", { plain = true })
  local ok, err = pcall(api.nvim_buf_call, t.buf, function()
    vim.cmd("let &undolevels = &undolevels")
    if t.linewise then
      api.nvim_buf_set_lines(t.buf, a[1], b[1] + 1, true, replacement == "" and {} or lines)
    else
      api.nvim_buf_set_text(t.buf, a[1], a[2], b[1], b[2], lines)
    end
  end)
  return ok, err
end

---@param t PiWorkbenchRange
function M.clear(t)
  if api.nvim_buf_is_valid(t.buf) then
    if t.mark then
      pcall(api.nvim_buf_del_extmark, t.buf, ns, t.mark)
    end
    if t.badge then
      pcall(api.nvim_buf_del_extmark, t.buf, ns, t.badge)
    end
  end
  t.mark, t.badge = nil, nil
end

---@param t PiWorkbenchRange
---@param label string
---@param hl string
function M.badge(t, label, hl)
  local a = M.position(t)
  if not a then
    return
  end
  t.badge = api.nvim_buf_set_extmark(t.buf, ns, a[1], a[2], {
    id = t.badge,
    virt_text = { { label, hl } },
    virt_text_pos = "eol",
    invalidate = true,
    end_row = a[1],
    end_col = a[2],
    undo_restore = false,
  })
end

return M
