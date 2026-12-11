local M = {}
local ns = vim.api.nvim_create_namespace("prose-spelling")
local ft = { markdown = true, text = true }
local enabled = true
local pending = {} ---@type table<integer, uv.uv_timer_t>

---@class ProseSpellRange
---@field first integer
---@field last integer
---@field include boolean

---@param buf integer
---@return table<integer, ProseSpellRange[]>?
local function markdown_ranges(buf)
  local ok, parser = pcall(vim.treesitter.get_parser, buf, "markdown")
  if not ok or not parser or not vim.treesitter.language.add("markdown_inline") then
    return
  end
  local ranges = {} ---@type table<integer, ProseSpellRange[]>
  parser:parse(true)
  parser:for_each_tree(function(tree, child)
    local lang = child:lang()
    if lang ~= "markdown" and lang ~= "markdown_inline" then
      return
    end
    local query = vim.treesitter.query.get(lang, "highlights")
    if not query then
      return
    end
    for id, node in query:iter_captures(tree:root(), buf) do
      local name = query.captures[id]
      if name == "spell" or name == "nospell" then
        local first_row, first_col, last_row, last_col = node:range()
        for row = first_row, last_row do
          ranges[row] = ranges[row] or {}
          table.insert(ranges[row], {
            first = row == first_row and first_col or 0,
            last = row == last_row and last_col or math.huge,
            include = name == "spell",
          })
        end
      end
    end
  end)
  return ranges
end

---@param ranges ProseSpellRange[]?
---@param start integer
---@param stop integer
local function is_prose(ranges, start, stop)
  local included = false
  for _, range in ipairs(ranges or {}) do
    if range.include then
      included = included or (range.first <= start and range.last >= stop)
    elseif range.first < stop and range.last > start then
      return false
    end
  end
  return included
end

---@param buf integer
local function refresh(buf)
  if not vim.api.nvim_buf_is_loaded(buf) then
    return
  end
  local count = vim.api.nvim_buf_line_count(buf)
  if
    not enabled
    or not ft[vim.bo[buf].filetype]
    or vim.bo[buf].buftype ~= ""
    or count > 10000
    or vim.api.nvim_buf_get_offset(buf, count) > 512 * 1024
  then
    vim.diagnostic.reset(ns, buf)
    return
  end

  local markdown = vim.bo[buf].filetype == "markdown"
  -- Skip Markdown rather than spellchecking code and URLs if parsers/queries are not ready yet.
  local ranges = markdown and markdown_ranges(buf) or {}
  local diagnostics = {} ---@type vim.Diagnostic.Set[]
  vim.api.nvim_buf_call(buf, function()
    for i, line in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
      local row = i - 1
      if not markdown or ranges[row] then
        -- Preserve byte offsets while masking bare URLs, which Markdown's parser may treat as prose.
        local prose = line:gsub("https?://[^%s<>]+", function(url)
          return string.rep(" ", #url)
        end)
        for _, problem in ipairs(vim.spell.check(prose)) do
          local word, kind, start = unpack(problem)
          local col = start - 1
          local end_col = col + #word
          if kind ~= "caps" and (not markdown or is_prose(ranges[row], col, end_col)) then
            diagnostics[#diagnostics + 1] = {
              lnum = row,
              col = col,
              end_col = end_col,
              severity = vim.diagnostic.severity.HINT,
              source = "spelling",
              code = kind,
              message = "Check spelling: " .. word,
              user_data = { word = word },
            }
          end
        end
      end
    end
  end)
  vim.diagnostic.set(ns, buf, diagnostics)
end

---@param buf integer
local function cancel(buf)
  local timer = pending[buf]
  if timer then
    timer:close()
    pending[buf] = nil
  end
end

---@param buf integer
local function queue(buf)
  cancel(buf)
  pending[buf] = vim.defer_fn(function()
    pending[buf] = nil
    refresh(buf)
  end, 250)
end

local function correct()
  local buf = vim.api.nvim_get_current_buf()
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))
  cancel(buf)
  refresh(buf)
  for _, diagnostic in ipairs(vim.diagnostic.get(buf, { namespace = ns, lnum = row - 1 })) do
    if col >= diagnostic.col and col < diagnostic.end_col then
      local word = diagnostic.user_data.word
      local suggestions = vim.fn.spellsuggest(word, 25)
      local choices = vim.tbl_map(function(suggestion)
        return { text = suggestion, add = false }
      end, suggestions)
      table.insert(choices, { text = "Add to dictionary: " .. word, add = true })
      local tick = vim.api.nvim_buf_get_changedtick(buf)
      vim.ui.select(choices, {
        prompt = "Correct spelling: " .. word,
        kind = "spelling",
        format_item = function(item)
          return item.text
        end,
      }, function(choice)
        if not choice or not enabled or not vim.api.nvim_buf_is_loaded(buf) then
          return
        end
        if
          tick ~= vim.api.nvim_buf_get_changedtick(buf)
          or not vim.bo[buf].modifiable
          or not ft[vim.bo[buf].filetype]
        then
          vim.notify("Spelling correction skipped: buffer changed", vim.log.levels.WARN)
          return
        end
        if choice.add then
          local ok, err = pcall(vim.api.nvim_buf_call, buf, function()
            vim.cmd.spellgood({ args = { word } })
          end)
          if not ok then
            vim.notify(tostring(err), vim.log.levels.WARN)
          end
          for _, other in ipairs(vim.api.nvim_list_bufs()) do
            if vim.api.nvim_buf_is_loaded(other) and ft[vim.bo[other].filetype] then
              queue(other)
            end
          end
        else
          vim.api.nvim_buf_set_text(buf, row - 1, diagnostic.col, row - 1, diagnostic.end_col, { choice.text })
          queue(buf)
        end
      end)
      return
    end
  end
  vim.notify(enabled and "No spelling diagnostic under the cursor" or "Spelling diagnostics are off")
end

---@param initially_enabled? boolean
function M.setup(initially_enabled)
  enabled = initially_enabled ~= false
  vim.diagnostic.config({ underline = true, signs = false }, ns)
  local group = vim.api.nvim_create_augroup("ProseSpelling", { clear = true })
  vim.api.nvim_create_autocmd("FileType", {
    group = group,
    callback = function(ev)
      if ft[ev.match] and vim.bo[ev.buf].buftype == "" then
        for _, lhs in ipairs({ "z=", "<leader>fs" }) do
          vim.keymap.set("n", lhs, correct, { buf = ev.buf, desc = "Pick spelling correction" })
        end
        queue(ev.buf)
      else
        local mappings = vim.api.nvim_buf_get_keymap(ev.buf, "n")
        for _, mapping in ipairs(mappings) do
          if mapping.callback == correct then
            vim.keymap.del("n", mapping.lhs, { buf = ev.buf })
          end
        end
        cancel(ev.buf)
        vim.diagnostic.reset(ns, ev.buf)
      end
    end,
  })
  vim.api.nvim_create_autocmd({ "BufEnter", "TextChanged", "TextChangedI", "InsertLeave", "BufWritePost" }, {
    group = group,
    callback = function(ev)
      if enabled and ft[vim.bo[ev.buf].filetype] then
        queue(ev.buf)
      end
    end,
  })
  vim.api.nvim_create_autocmd("BufUnload", {
    group = group,
    callback = function(ev)
      cancel(ev.buf)
      vim.diagnostic.reset(ns, ev.buf)
    end,
  })
  vim.api.nvim_create_user_command("ToggleSpellcheck", function()
    enabled = not enabled
    if enabled then
      for _, buf in ipairs(vim.api.nvim_list_bufs()) do
        if vim.api.nvim_buf_is_loaded(buf) and ft[vim.bo[buf].filetype] then
          queue(buf)
        end
      end
    else
      for buf in pairs(pending) do
        cancel(buf)
      end
      vim.diagnostic.reset(ns)
    end
    vim.notify(enabled and "Spelling diagnostics enabled (Markdown and text)" or "Spelling diagnostics disabled")
  end, { desc = "Toggle spelling diagnostics for Markdown and plain text" })
end

return M
