local M = {}
local underline_ns = vim.api.nvim_create_namespace("prose-spelling-underline")
local quickfix_context = "prose-spelling"

---@class ProseSpellingIssue
---@field lnum integer
---@field col integer
---@field end_col integer
---@field word string

-- Keep spelling out of vim.diagnostic so every code diagnostics consumer stays clean.
local issues_by_buf = {} ---@type table<integer, ProseSpellingIssue[]>
local ft = { markdown = true, text = true }
local enabled = false
local underlines_hidden = false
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
---@return integer
function M.count(buf)
  buf = buf == 0 and vim.api.nvim_get_current_buf() or buf
  return #(issues_by_buf[buf] or {})
end

---@param buf integer
---@param issues ProseSpellingIssue[]
local function underline(buf, issues)
  if underlines_hidden then
    return
  end
  vim.api.nvim_buf_clear_namespace(buf, underline_ns, 0, -1)
  for _, issue in ipairs(issues) do
    vim.api.nvim_buf_set_extmark(buf, underline_ns, issue.lnum, issue.col, {
      end_col = issue.end_col,
      hl_group = "ProseSpellingUnderline",
      -- Prefer spelling's dotted underline over Markdown emphasis.
      priority = vim.hl.priorities.diagnostics,
      strict = false,
    })
  end
end

local function clear_underlines()
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buf) then
      vim.api.nvim_buf_clear_namespace(buf, underline_ns, 0, -1)
    end
  end
end

---Hide only the marks while an interactive picker reads input; keep spelling results current.
---@param action fun()
function M.without_underlines(action)
  if not enabled or underlines_hidden then
    action()
    return
  end
  underlines_hidden = true
  clear_underlines()
  local ok, err = pcall(action)
  underlines_hidden = false
  if enabled then
    for _, buf in ipairs(vim.api.nvim_list_bufs()) do
      if vim.api.nvim_buf_is_loaded(buf) and ft[vim.bo[buf].filetype] then
        underline(buf, issues_by_buf[buf] or {})
      end
    end
  end
  if not ok then
    error(err, 0)
  end
end

---@param buf integer
local function reset(buf)
  vim.api.nvim_buf_clear_namespace(buf, underline_ns, 0, -1)
  issues_by_buf[buf] = nil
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
    reset(buf)
    return
  end

  local markdown = vim.bo[buf].filetype == "markdown"
  -- Skip Markdown rather than spellchecking code and URLs if parsers/queries are not ready yet.
  local ranges = markdown and markdown_ranges(buf) or {}
  local issues = {} ---@type ProseSpellingIssue[]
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
            issues[#issues + 1] = { lnum = row, col = col, end_col = end_col, word = word }
          end
        end
      end
    end
  end)
  issues_by_buf[buf] = issues
  underline(buf, issues)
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

---Open a spelling-only quickfix list for the current buffer using the existing qf formatter.
function M.open_quickfix()
  local buf = vim.api.nvim_get_current_buf()
  cancel(buf)
  refresh(buf)
  local entries = {}
  local suggestions = {}
  for _, issue in ipairs(issues_by_buf[buf] or {}) do
    local word = issue.word
    if suggestions[word] == nil then
      suggestions[word] = vim.fn.spellsuggest(word, 1)[1] or "No suggestion"
    end
    entries[#entries + 1] = {
      bufnr = buf,
      lnum = issue.lnum + 1,
      col = issue.col + 1,
      end_col = issue.end_col + 1,
      text = word .. " → " .. suggestions[word],
    }
  end
  if #entries == 0 then
    vim.notify(enabled and "No spelling issues in this buffer" or "Spellcheck is off")
    return
  end
  local current = vim.fn.getqflist({ context = 0 })
  local list = { title = "Spelling", context = quickfix_context, items = entries }
  if current.context == quickfix_context then
    vim.fn.setqflist({}, "r", list)
  else
    list.nr = "$"
    vim.fn.setqflist({}, " ", list)
  end
  vim.cmd.copen()
end

---@param buf integer
---@return ProseSpellingIssue?
local function at_cursor(buf)
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))
  cancel(buf)
  refresh(buf)
  for _, issue in ipairs(issues_by_buf[buf] or {}) do
    if issue.lnum == row - 1 and col >= issue.col and col < issue.end_col then
      return issue
    end
  end
  vim.notify(enabled and "No spelling mistake under the cursor" or "Spellcheck is off")
end

local function correct()
  local buf = vim.api.nvim_get_current_buf()
  local issue = at_cursor(buf)
  if not issue then
    return
  end
  local word = issue.word
  local suggestions = vim.fn.spellsuggest(word, 25)
  if #suggestions == 0 then
    vim.notify("No spelling suggestions for " .. word)
    return
  end
  local tick = vim.api.nvim_buf_get_changedtick(buf)
  vim.ui.select(suggestions, { prompt = "Correct spelling: " .. word, kind = "spelling" }, function(choice)
    if not choice or not enabled or not vim.api.nvim_buf_is_loaded(buf) then
      return
    end
    if tick ~= vim.api.nvim_buf_get_changedtick(buf) or not vim.bo[buf].modifiable or not ft[vim.bo[buf].filetype] then
      vim.notify("Spelling correction skipped: buffer changed", vim.log.levels.WARN)
      return
    end
    vim.api.nvim_buf_set_text(buf, issue.lnum, issue.col, issue.lnum, issue.end_col, { choice })
    queue(buf)
  end)
end

---@param buf integer
---@param word string
---@param remove_from? string
local function change_dictionary(buf, word, remove_from)
  if not vim.api.nvim_buf_is_loaded(buf) or not ft[vim.bo[buf].filetype] then
    vim.notify("The spelling buffer is no longer available", vim.log.levels.WARN)
    return false
  end
  local ok, err = pcall(vim.api.nvim_buf_call, buf, function()
    local opts = { args = { word }, magic = { bar = false } }
    if not remove_from then
      vim.cmd.spellgood(opts)
      return
    end
    local files = vim.opt_local.spellfile:get() --[[@as string[] ]]
    for index, path in ipairs(files) do
      if path == remove_from then
        vim.cmd.spellundo(vim.tbl_extend("force", opts, { range = { index } }))
        return
      end
    end
    if #files > 0 then
      error("Spellfiles changed; reopen the dictionary picker", 0)
    end
    -- A fresh buffer may be using the default dictionary without an explicit 'spellfile'.
    vim.opt_local.spellfile = { remove_from }
    local removed, remove_err = pcall(vim.cmd.spellundo, opts)
    vim.opt_local.spellfile = files
    if not removed then
      error(remove_err, 0)
    end
  end)
  if not ok then
    vim.notify(tostring(err), vim.log.levels.ERROR)
    return false
  end
  if enabled then
    cancel(buf)
    refresh(buf)
    for _, other in ipairs(vim.api.nvim_list_bufs()) do
      if other ~= buf and vim.api.nvim_buf_is_loaded(other) and ft[vim.bo[other].filetype] then
        queue(other)
      end
    end
  end
  return true
end

local function add_word()
  local buf = vim.api.nvim_get_current_buf()
  local issue = at_cursor(buf)
  if issue then
    change_dictionary(buf, issue.word)
  end
end

---@return string[]
local function spellfiles()
  local files = vim.opt_local.spellfile:get() --[[@as string[] ]]
  if #files > 0 then
    return files
  end
  -- Match Neovim's default per-language dictionary, dropping the region suffix.
  local lang = vim.bo.spelllang:match("^[^,]+")
  local name = lang and vim.fs.basename(lang):match("^[^._]+")
  if not lang or not name then
    return {}
  end
  local dir = lang:find("/", 1, true) and vim.fs.dirname(lang)
    or vim.fs.joinpath(vim.fn.stdpath("data"), "site", "spell")
  return {
    vim.fs.joinpath(dir, name .. ".utf-8.add"),
    vim.fs.joinpath(dir, name .. ".ascii.add"),
  }
end

local function dictionary_picker()
  local buf = vim.api.nvim_get_current_buf()
  local files = spellfiles()
  require("snacks").picker.pick({
    title = "Custom Dictionary · Ctrl-D delete",
    layout = { preset = "select" },
    show_empty = true,
    format = "text",
    finder = function()
      local items = {}
      for _, file in ipairs(files) do
        local ok, lines = pcall(vim.fn.readfile, file)
        if ok then
          local seen = {}
          for _, line in ipairs(lines) do
            local word, flags = line:match("^([^#/][^/]*)(.*)$")
            if word and word:find("%S") and not flags:find("!", 1, true) and not seen[word] then
              seen[word] = true
              items[#items + 1] = { text = word, spellfile = file }
            end
          end
        end
      end
      return items
    end,
    confirm = function(picker)
      picker:close()
    end,
    actions = {
      delete_word = function(picker, item)
        if item and change_dictionary(buf, item.text, item.spellfile) then
          picker:refresh()
        end
      end,
    },
    win = {
      input = { keys = { ["<c-d>"] = { "delete_word", mode = { "i", "n" }, desc = "[D]elete word" } } },
      list = { keys = { ["<c-d>"] = { "delete_word", desc = "[D]elete word" } } },
    },
  })
end

---@param direction integer
local function jump_spelling(direction)
  local buf = vim.api.nvim_get_current_buf()
  if pending[buf] then
    cancel(buf)
    refresh(buf)
  end
  local issues = issues_by_buf[buf] or {}
  if #issues == 0 then
    return
  end
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))
  row = row - 1
  local forward = direction > 0
  local first, last = forward and 1 or #issues, forward and #issues or 1
  local target = first
  for i = first, last, direction do
    local issue = issues[i]
    if
      (forward and (issue.lnum > row or (issue.lnum == row and issue.col > col)))
      or (not forward and (issue.lnum < row or (issue.lnum == row and issue.col < col)))
    then
      target = i
      break
    end
  end
  local issue = issues[(target - 1 + (vim.v.count1 - 1) * direction) % #issues + 1]
  vim.cmd.normal({ "m'", bang = true })
  vim.api.nvim_win_set_cursor(0, { issue.lnum + 1, issue.col })
  vim.cmd.normal({ "zv", bang = true })
end

function M.setup()
  enabled = true
  local group = vim.api.nvim_create_augroup("ProseSpelling", { clear = true })

  ---@type [string, fun(), string][]
  local mappings = {
    { "<leader>sl", M.open_quickfix, "[S]pelling: [L]ist mistakes" },
    { "<leader>sf", correct, "[S]pelling: [F]ix spelling" },
    { "<leader>sa", add_word, "[S]pelling: [A]dd word to dictionary" },
    { "<leader>sd", dictionary_picker, "[S]pelling: Browse custom [D]ictionary" },
    { "z=", correct, "Pick spelling correction" },
    {
      "[s",
      function()
        jump_spelling(-1)
      end,
      "Previous [s]pelling mistake",
    },
    {
      "]s",
      function()
        jump_spelling(1)
      end,
      "Next [s]pelling mistake",
    },
  }
  vim.api.nvim_create_autocmd("FileType", {
    group = group,
    callback = function(ev)
      if ft[ev.match] and vim.bo[ev.buf].buftype == "" then
        for _, mapping in ipairs(mappings) do
          vim.keymap.set("n", mapping[1], mapping[2], { buf = ev.buf, desc = mapping[3] })
        end
        queue(ev.buf)
      else
        for _, active in ipairs(vim.api.nvim_buf_get_keymap(ev.buf, "n")) do
          for _, mapping in ipairs(mappings) do
            if active.callback == mapping[2] then
              vim.keymap.del("n", active.lhs, { buf = ev.buf })
              break
            end
          end
        end
        cancel(ev.buf)
        reset(ev.buf)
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
      reset(ev.buf)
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
      clear_underlines()
      issues_by_buf = {}
    end
    vim.notify(enabled and "Spellcheck enabled (Markdown and text)" or "Spellcheck disabled")
  end, { desc = "Toggle spellcheck for Markdown and plain text" })
end

return M
