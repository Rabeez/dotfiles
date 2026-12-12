local M = {}
local ns = vim.api.nvim_create_namespace("prose-spelling")
local underline_ns = vim.api.nvim_create_namespace("prose-spelling-underline")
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
---@return integer
function M.count(buf)
  return vim.diagnostic.count(buf, { namespace = ns })[vim.diagnostic.severity.HINT] or 0
end

---@param buf integer
---@param diagnostics vim.Diagnostic.Set[]
local function underline(buf, diagnostics)
  vim.api.nvim_buf_clear_namespace(buf, underline_ns, 0, -1)
  for _, diagnostic in ipairs(diagnostics) do
    vim.api.nvim_buf_set_extmark(buf, underline_ns, diagnostic.lnum, diagnostic.col, {
      end_col = diagnostic.end_col,
      hl_group = "ProseSpellingUnderline",
      strict = false,
    })
  end
end

---@param buf integer
local function reset(buf)
  vim.api.nvim_buf_clear_namespace(buf, underline_ns, 0, -1)
  vim.diagnostic.reset(ns, buf)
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
  if buf == vim.api.nvim_get_current_buf() and vim.api.nvim_get_mode().mode:sub(1, 1) == "i" then
    underline(buf, diagnostics)
  end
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

---@param buf integer
---@return vim.Diagnostic?
local function at_cursor(buf)
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))
  cancel(buf)
  refresh(buf)
  for _, diagnostic in ipairs(vim.diagnostic.get(buf, { namespace = ns, lnum = row - 1 })) do
    if col >= diagnostic.col and col < diagnostic.end_col then
      return diagnostic
    end
  end
  vim.notify(enabled and "No spelling mistake under the cursor" or "Spelling diagnostics are off")
end

local function correct()
  local buf = vim.api.nvim_get_current_buf()
  local diagnostic = at_cursor(buf)
  if not diagnostic then
    return
  end
  local word = diagnostic.user_data.word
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
    vim.api.nvim_buf_set_text(buf, diagnostic.lnum, diagnostic.col, diagnostic.end_lnum, diagnostic.end_col, { choice })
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
  local diagnostic = at_cursor(buf)
  if diagnostic then
    change_dictionary(buf, diagnostic.user_data.word)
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
  vim.diagnostic.jump({ count = direction * vim.v.count1, namespace = ns })
end

---@param direction integer
local function jump_diagnostics(direction)
  local namespaces = vim.tbl_filter(function(namespace)
    return namespace ~= ns
  end, vim.tbl_keys(vim.diagnostic.get_namespaces()))
  vim.diagnostic.jump({ count = direction * vim.v.count1, namespace = namespaces })
end

---@param initially_enabled? boolean
function M.setup(initially_enabled)
  enabled = initially_enabled ~= false
  vim.diagnostic.config({ underline = false, signs = false, virtual_text = false, virtual_lines = false }, ns)
  local group = vim.api.nvim_create_augroup("ProseSpelling", { clear = true })
  vim.keymap.set("n", "[d", function()
    jump_diagnostics(-1)
  end, { desc = "Previous [d]iagnostic" })
  vim.keymap.set("n", "]d", function()
    jump_diagnostics(1)
  end, { desc = "Next [d]iagnostic" })

  ---@type [string, fun(), string][]
  local mappings = {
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
  -- ModeChanged catches Ctrl-C, which skips InsertLeave.
  vim.api.nvim_create_autocmd("ModeChanged", {
    group = group,
    callback = function(ev)
      -- The event match is "old_mode:new_mode".
      local was_insert = ev.match:sub(1, 1) == "i"
      local is_insert = ev.match:find(":i", 1, true) ~= nil
      if was_insert and not is_insert then
        vim.api.nvim_buf_clear_namespace(ev.buf, underline_ns, 0, -1)
      elseif is_insert and not was_insert and enabled and ft[vim.bo[ev.buf].filetype] and not pending[ev.buf] then
        underline(ev.buf, vim.diagnostic.get(ev.buf, { namespace = ns }))
      end
    end,
  })
  vim.api.nvim_create_autocmd("BufLeave", {
    group = group,
    callback = function(ev)
      vim.api.nvim_buf_clear_namespace(ev.buf, underline_ns, 0, -1)
    end,
  })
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
      vim.api.nvim_buf_clear_namespace(0, underline_ns, 0, -1)
      vim.diagnostic.reset(ns)
    end
    vim.notify(enabled and "Spelling diagnostics enabled (Markdown and text)" or "Spelling diagnostics disabled")
  end, { desc = "Toggle spelling diagnostics for Markdown and plain text" })
end

return M
