local M = {}
local api = vim.api
local context = require("pi_workbench.context")
M.icons = {
  robot = "󰚩 ",
  ready = "✓ ",
  warning = " ",
  history = "󰋚 ",
  file = "󰈔 ",
  spinner = { "⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧" },
}

function M.title(label)
  return " " .. M.icons.robot .. " " .. label .. " "
end

function M.notify(message, level)
  vim.notify(message, level or vim.log.levels.INFO, { title = "Pi Workbench" })
end

function M.map(buf, mode, key, fn, desc)
  vim.keymap.set(mode, key, fn, { buffer = buf, nowait = true, silent = true, desc = desc })
end

local function float(label, width, height, enter, decoration)
  local buf = api.nvim_create_buf(false, true)
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].swapfile = false
  vim.bo[buf].modeline = false
  vim.b[buf].disable_autoformat = true
  width = math.max(1, math.min(width, vim.o.columns - 4))
  height = math.max(1, math.min(height, vim.o.lines - 5))
  local win = api.nvim_open_win(buf, enter, {
    relative = "editor",
    width = width,
    height = height,
    row = math.max(0, math.floor((vim.o.lines - height) / 3)),
    col = math.max(0, math.floor((vim.o.columns - width) / 2)),
    border = "rounded",
    title = decoration and decoration.title or M.title(label),
    footer = decoration and decoration.footer,
    footer_pos = decoration and "left" or nil,
    title_pos = "left",
    style = "minimal",
    zindex = 55,
  })
  vim.wo[win].wrap = true
  local function close()
    if api.nvim_win_is_valid(win) then
      api.nvim_win_close(win, true)
    end
  end
  M.map(buf, "n", "q", close, "Close")
  return buf, win, close
end

function M.fill(buf, lines)
  vim.bo[buf].modifiable = true
  api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modified = false
  vim.bo[buf].modifiable = false
end

function M.result(label, text, ft, enter)
  if enter == nil then
    enter = true
  end
  local lines = vim.split(text, "\n", { plain = true })
  local buf, win, close = float(label, 92, math.max(8, math.min(#lines, 24)), enter)
  M.fill(buf, lines)
  if ft then
    vim.bo[buf].filetype = ft
  end
  return buf, win, close
end

local answer_ns = api.nvim_create_namespace("pi_workbench.answer")

---@param question string?
---@param answer string
---@param enter? boolean
---@param selection? string
---@param location? string
---@param actions? { inspect: fun(), follow: fun() }
function M.answer(question, answer, enter, selection, location, actions)
  local asked = vim.split(question or "(question not retained)", "\n", { plain = true })
  local context_lines = selection and vim.split(selection, "\n", { plain = true }) or nil
  local reply = vim.split(answer, "\n", { plain = true })
  local buf, win = float("Answer", 124, math.floor(vim.o.lines * 0.78), enter ~= false)
  vim.bo[buf].filetype = "markdown"
  local expanded = false
  local context_row = #asked + 3
  local function render()
    local lines = { "Question", "" }
    vim.list_extend(lines, asked)
    if context_lines then
      lines[#lines + 1] = ""
      lines[#lines + 1] = ("%s Context · %d %s · Click or Enter to %s"):format(
        expanded and "▾" or "▸",
        #context_lines,
        #context_lines == 1 and "line" or "lines",
        expanded and "collapse" or "expand"
      )
      if expanded then
        if location then
          lines[#lines + 1] = location
        end
        vim.list_extend(lines, context_lines)
      end
    elseif location then
      vim.list_extend(lines, { "", "Context · " .. location })
    end
    vim.list_extend(lines, { "", "Answer", "" })
    local answer_row = #lines - 2
    vim.list_extend(lines, reply)
    M.fill(buf, lines)
    api.nvim_buf_clear_namespace(buf, answer_ns, 0, -1)
    for _, row in ipairs({ 0, answer_row }) do
      api.nvim_buf_set_extmark(buf, answer_ns, row, 0, { line_hl_group = "Title" })
    end
    for row = 2, #asked + 1 do
      api.nvim_buf_set_extmark(buf, answer_ns, row, 0, { line_hl_group = "DiffAdd" })
    end
    if context_lines or location then
      api.nvim_buf_set_extmark(buf, answer_ns, context_row, 0, { line_hl_group = "Special" })
      if expanded then
        for row = context_row + 1, context_row + #context_lines + (location and 1 or 0) do
          api.nvim_buf_set_extmark(buf, answer_ns, row, 0, { line_hl_group = "DiffChange" })
        end
      end
    end
  end
  render()
  if context_lines then
    local function toggle()
      expanded = not expanded
      render()
      api.nvim_win_set_cursor(win, { context_row + 1, 0 })
    end
    M.map(buf, "n", "<CR>", function()
      if api.nvim_win_get_cursor(win)[1] == context_row + 1 then
        toggle()
      end
    end, "Toggle selection context")
    vim.keymap.set("n", "<LeftMouse>", function()
      local pos = vim.fn.getmousepos()
      if pos.winid == win and pos.line == context_row + 1 then
        vim.schedule(function()
          if api.nvim_win_is_valid(win) then
            toggle()
          end
        end)
        return ""
      end
      return "<LeftMouse>"
    end, { buffer = buf, expr = true, desc = "Click to toggle selection context" })
  end
  if actions then
    api.nvim_win_set_config(win, {
      footer = { { " y Copy · f Follow up · i Inspect sent context · q Close ", "Comment" } },
      footer_pos = "left",
    })
    M.map(buf, "n", "y", function()
      vim.fn.setreg("+", answer)
      M.notify("Answer copied")
    end, "Copy answer")
    M.map(buf, "n", "f", actions.follow, "Follow up")
    M.map(buf, "n", "i", actions.inspect, "Inspect exact sent context")
  end
  return buf, win
end

local status_ns = api.nvim_create_namespace("pi_workbench.status")

---@param buf integer
---@param lines string[]
local function render_status(buf, lines)
  M.fill(buf, lines)
  api.nvim_buf_clear_namespace(buf, status_ns, 0, -1)
  local function highlight(row, first, last, group)
    if first < last then
      api.nvim_buf_set_extmark(buf, status_ns, row - 1, first, { end_col = last, hl_group = group, priority = 150 })
    end
  end
  for row, line in ipairs(lines) do
    local label, after = line:match("^  (.-):%s+()")
    if label and after then
      local value = line:sub(after)
      highlight(row, 2, #label + 3, "Identifier")
      local group
      if value == "unknown" or value == "none" then
        group = "Comment"
      elseif label == "Status" or label == "Readiness" or label == "Last error / cancel" then
        local state = value:match("^%w+")
        if vim.tbl_contains({ "ready", "complete", "applied" }, state) then
          group = "DiagnosticOk"
        elseif vim.tbl_contains({ "failed", "timeout", "invalid" }, state) then
          group = "DiagnosticError"
        elseif vim.tbl_contains({ "stale", "cancelled", "rejected" }, state) then
          group = "DiagnosticWarn"
        else
          group = "DiagnosticInfo"
        end
      elseif label == "Provider quota" or label == "Context used (estimate)" then
        local pct = tonumber(value:match("^([%d.]+)%%"))
        if pct then
          local meter = require("pi_workbench.usage")
          local quota = label == "Provider quota"
          local severity = meter.severity(
            quota and "quota" or "context",
            quota and (100 - pct) or pct,
            quota and value:find("!", 1, true) ~= nil
          )
          group = ({ "DiagnosticOk", "DiagnosticWarn", "DiagnosticError" })[severity + 1]
        end
      elseif label:find("model", 1, true) or label == "Native thread" then
        group = "Special"
      elseif value:match("^%d") then
        group = "Number"
      end
      if group then
        highlight(row, after - 1, #line, group)
      end
    elseif line:match("%S") then
      local start = assert(line:find("%S"))
      highlight(row, start - 1, #line, "Title")
    end
  end
end

---A fixed window-border footer stays visible while the report scrolls.
---@param indicator string
---@param indicator_hl string
---@param lines string[]
function M.status(indicator, indicator_hl, lines, refresh, history, latest)
  local function title(mark, hl)
    return { { M.title("Pi Workbench"), "FloatTitle" }, { mark .. " ", hl } }
  end
  local buf, win = float("Status", 122, math.floor(vim.o.lines * 0.82), true, {
    title = title(indicator, indicator_hl),
    footer = { { " r Refresh · l Latest · h History · q Close ", "Comment" } },
  })
  vim.wo[win].wrap = false
  vim.wo[win].cursorline = false
  vim.bo[buf].filetype = "checkhealth"
  render_status(buf, lines)
  vim.bo[buf].readonly = true
  M.map(buf, "n", "r", function()
    local report, mark, hl = refresh()
    vim.bo[buf].readonly = false
    render_status(buf, report)
    vim.bo[buf].readonly = true
    api.nvim_win_set_config(win, { title = title(mark, hl) })
  end, "Refresh status")
  M.map(buf, "n", "h", history, "Open project history")
  M.map(buf, "n", "l", latest, "View latest request")
end

local function pick_files(root, excluded, picker_options, cb)
  local snacks = package.loaded.snacks
  if snacks and snacks.picker then
    snacks.picker.files(vim.tbl_extend("force", (picker_options or context.options)(root, excluded), {
      title = M.title("Attach"),
      confirm = function(picker, item)
        item = item or picker:current()
        local path = item and (item.file or item.text)
        if type(path) == "string" then
          local full = path:sub(1, 1) == "/" and path or vim.fs.joinpath(item.cwd or root, path)
          path = context.relative(root, vim.fs.normalize(full))
          -- On macOS a picker may return an absolute OS alias (e.g. /var).
          if not path then
            local real = vim.uv.fs_realpath(full)
            path = real and context.relative(root, real)
          end
        else
          path = nil
        end
        picker:close()
        if not path then
          M.notify("No project file was selected for attachment", vim.log.levels.WARN)
          return
        end
        vim.schedule(function()
          cb(path)
        end)
      end,
    }))
    return
  end
  if vim.fn.executable("rg") == 0 then
    M.notify("Install Snacks with rg/fd, or ripgrep for file lookup", vim.log.levels.WARN)
    return
  end
  local cmd = { "rg", "--no-config", "--files", "--hidden", "--null" }
  for _, dir in ipairs(excluded) do
    vim.list_extend(cmd, { "--glob", "!**/" .. dir .. "/**" })
  end
  vim.system(cmd, { cwd = root }, function(result)
    vim.schedule(function()
      if result.code > 1 then
        M.notify("Could not enumerate project files", vim.log.levels.WARN)
        return
      end
      local files = vim.split(result.stdout or "", "\0", { plain = true, trimempty = true })
      vim.ui.select(files, { prompt = "Attach project file" }, cb)
    end)
  end)
end

---@param label string
---@param spec PiWorkbenchPrompt
function M.prompt(label, spec)
  local initial = vim.split(spec.draft or "", "\n", { plain = true })
  local buf, win, close = float(label, 86, 14, true)
  local ns = api.nvim_create_namespace("pi_workbench.prompt")
  local paths = vim.deepcopy(spec.paths or {})
  local state = { submitted = false }
  local function hints()
    if not api.nvim_win_is_valid(win) then
      return
    end
    api.nvim_buf_clear_namespace(buf, ns, 0, -1)
    local view = {
      {
        {
          "Ctrl-S / Enter (normal) submit · q cancel",
          "Comment",
        },
      },
    }
    view[#view + 1] = { { "@ file · gb buffer · gd diagnostics · Ctrl-D remove", "Comment" } }
    for _, detail in ipairs(spec.details or {}) do
      view[#view + 1] = { { detail, "Comment" } }
    end
    if spec.excerpt then
      view[#view + 1] = { { "ge preview and attach symbol / diagnostic / Git hunk", "Comment" } }
    end
    local attachments = {}
    if #paths > 0 then
      attachments[1] = { { (" Attachments (%d) "):format(#paths), "Title" } }
      for _, path in ipairs(paths) do
        attachments[#attachments + 1] = {
          { " " .. M.icons.file .. path, "Special" },
          { " · " .. spec.describe(path), "Comment" },
        }
      end
      api.nvim_buf_set_extmark(buf, ns, 0, 0, { virt_lines_above = true, virt_lines = attachments })
    end
    api.nvim_win_set_config(win, {
      footer = {
        {
          #paths == 0 and " No attachments · @ to add " or (" %d attached · Ctrl-D removes last "):format(#paths),
          "Comment",
        },
      },
      footer_pos = "left",
    })
    local width = api.nvim_win_get_width(win)
    local rule = math.max(1, math.floor(width * 0.55))
    table.insert(view, 1, { { string.rep(" ", math.floor((width - rule) / 2)) .. string.rep("─", rule), "Comment" } })
    local count = api.nvim_buf_line_count(buf)
    local rows = api.nvim_win_text_height(win, {}).all
    local limit = math.max(1, math.min(vim.o.lines - 5, math.floor(vim.o.lines * 0.75)))
    local height = math.min(limit, math.max(14, rows + #view + 2))
    for _ = 1, math.max(0, height - rows - #view) do
      table.insert(view, 1, { { "", "Comment" } })
    end
    api.nvim_buf_set_extmark(buf, ns, count - 1, 0, { virt_lines = view })
    api.nvim_win_set_height(win, height)
  end
  api.nvim_buf_set_lines(buf, 0, -1, false, initial)
  api.nvim_create_autocmd({ "TextChanged", "TextChangedI" }, { buffer = buf, callback = hints })
  hints()
  local function add(path, confirmed_excerpt)
    if not path or not api.nvim_win_is_valid(win) then
      return
    end
    if
      path ~= context.diagnostics_ref
      and not confirmed_excerpt
      and not context.resolve(spec.root, path, spec.excluded)
    then
      M.notify("File is outside attachment scope", vim.log.levels.WARN)
      return
    end
    if not vim.tbl_contains(paths, path) then
      if #paths >= spec.max_files then
        M.notify("Attachment count limit reached", vim.log.levels.WARN)
        return
      end
      paths[#paths + 1] = path
    end
    api.nvim_set_current_win(win)
    hints()
    if api.nvim_win_get_cursor(win)[1] == 1 then
      vim.fn.winrestview({ topline = 1, topfill = #paths + 1 })
    end
  end
  local function attach()
    pick_files(spec.root, spec.excluded, spec.file_picker_options, add)
  end
  M.map(buf, "n", "gb", function()
    if spec.open_buffers then
      vim.ui.select(spec.open_buffers(), { prompt = "Attach open project buffer" }, add)
    end
  end, "Attach an open project buffer")
  M.map(buf, "n", "gd", function()
    add(context.diagnostics_ref)
  end, "Attach project diagnostics")
  if spec.excerpt then
    M.map(buf, "n", "ge", function()
      local choices = {
        { "symbol", "Symbol under cursor" },
        { "diagnostic", "Diagnostic on cursor line" },
        { "hunk", "Git hunk at cursor" },
      }
      vim.ui.select(choices, {
        prompt = "Attach excerpt",
        format_item = function(item)
          return item[2]
        end,
      }, function(choice)
        if not choice or not api.nvim_win_is_valid(win) then
          return
        end
        spec.excerpt(choice[1], function(path, text)
          if not api.nvim_win_is_valid(win) then
            return
          end
          local preview, preview_win, close_preview =
            M.result("Excerpt · " .. choice[2], text or "", choice[1] == "hunk" and "diff" or nil)
          api.nvim_win_set_config(
            preview_win,
            { footer = { { " Enter Attach · q Cancel ", "Comment" } }, footer_pos = "left" }
          )
          M.map(preview, "n", "<CR>", function()
            close_preview()
            add(path, true)
          end, "Attach this excerpt")
        end)
      end)
    end, "Preview and attach editor excerpt")
  end
  local function submit()
    local draft = table.concat(api.nvim_buf_get_lines(buf, 0, -1, false), "\n")
    if not draft:find("%S") then
      M.notify("Enter an instruction first")
      return
    end
    local prepared, err = spec.prepare(draft, paths)
    if not prepared then
      M.notify(err, vim.log.levels.WARN)
      return
    end
    state.submitted = true
    vim.cmd.stopinsert()
    close()
    spec.submit(prepared)
  end
  M.map(buf, "n", "<CR>", submit, "Submit instruction")
  M.map(buf, { "i", "n" }, "<C-CR>", submit, "Submit instruction")
  M.map(buf, { "i", "n" }, "<C-s>", submit, "Submit instruction")
  M.map(buf, "n", "@", attach, "Attach project file")
  vim.keymap.set("i", "@", function()
    local pos = api.nvim_win_get_cursor(win)
    local before = api.nvim_get_current_line():sub(1, pos[2])
    if before == "" or before:match("%s$") then
      vim.schedule(function()
        if api.nvim_win_is_valid(win) then
          vim.cmd.stopinsert()
          attach()
        end
      end)
      return ""
    end
    return "@"
  end, { buffer = buf, expr = true, desc = "Attach project file (at word start)" })
  M.map(buf, { "n", "i" }, "<C-d>", function()
    table.remove(paths)
    hints()
  end, "Remove last attachment")
  api.nvim_create_autocmd("BufWipeout", {
    buffer = buf,
    once = true,
    callback = function()
      if not state.submitted and spec.cancel then
        spec.cancel()
      end
    end,
  })
  vim.cmd.startinsert()
end

local function with_final_newline(s)
  return s:sub(-1) == "\n" and s or (s .. "\n")
end

---@param entry PiWorkbenchReview
---@param handlers? PiWorkbenchReviewActions
function M.review(entry, handlers)
  local actionable = handlers and handlers.apply
  local keys = { actionable and "ga Apply" or "Read-only" }
  if handlers and handlers.reject then
    keys[#keys + 1] = "gr Reject"
  end
  if handlers and handlers.revise then
    keys[#keys + 1] = "r Revise"
  end
  keys[#keys + 1] = "[a / ]a Hunk · q Close"
  local controls = table.concat(keys, " · ")
  local original = table.concat(entry.original, "\n")
  local replacement = entry.value
  local diff =
    vim.diff(with_final_newline(original), with_final_newline(replacement), { result_type = "unified", ctxlen = 3 })
  -- Unified diff normally normalizes the last newline. Explicit EOF labels show
  -- that difference (and empty vs. a single newline) without hiding whitespace.
  local function suffix(s)
    return s == "" and "empty" or (s:sub(-1) == "\n" and "ends in newline" or "no terminal newline")
  end
  local location = entry.req.origin or {}
  local body = ("# %s:%s\n# %s\n# Before: %s · After: %s\n%s\n%s"):format(
    location.path or "[buffer]",
    location.start and location.start[1] + 1 or "?",
    controls,
    suffix(original),
    suffix(replacement),
    entry.reason and ("# Apply unavailable: " .. entry.reason .. "\n") or "",
    diff ~= "" and diff or (original == replacement and "# No change" or "# Only the final newline differs")
  )
  local buf, win, close = M.result(entry.req.diagnostic and "Review diagnostic fix" or "Review", body, "diff")
  local function jump(direction)
    local current = api.nvim_win_get_cursor(win)[1]
    local lines = api.nvim_buf_get_lines(buf, 0, -1, false)
    for line = current + direction, direction == 1 and #lines or 1, direction do
      if lines[line]:match("^@@") then
        api.nvim_win_set_cursor(win, { line, 0 })
        return
      end
    end
  end
  M.map(buf, "n", "]a", function()
    jump(1)
  end, "Next proposed hunk")
  M.map(buf, "n", "[a", function()
    jump(-1)
  end, "Previous proposed hunk")
  if actionable then
    local function apply()
      if actionable() then
        close()
      end
    end
    M.map(buf, "n", "ga", apply, "Apply edit")
    M.map(buf, "n", "a", apply, "Apply edit")
  end
  if handlers and handlers.reject then
    local function reject()
      handlers.reject()
      close()
    end
    M.map(buf, "n", "gr", reject, "Reject edit")
    M.map(buf, "n", "x", reject, "Reject edit")
  end
  if handlers and handlers.revise then
    M.map(buf, "n", "r", function()
      close()
      handlers.revise()
    end, "Revise edit")
    M.map(buf, "x", "r", function()
      local first, last = vim.fn.line("v"), vim.fn.line(".")
      local selected =
        table.concat(api.nvim_buf_get_lines(buf, math.min(first, last) - 1, math.max(first, last), false), "\n")
      if #selected > 8192 then
        M.notify("Select a smaller diff excerpt", vim.log.levels.WARN)
        return
      end
      vim.cmd.normal({ bang = true, args = { "\27" } })
      close()
      handlers.revise(selected)
    end, "Revise with selected diff lines")
  end
end

---@param items PiWorkbenchLocation[]
---@param title string
---@return integer
function M.qf(items, title)
  vim.fn.setqflist({}, " ", { title = title, items = items })
  return vim.fn.getqflist({ id = 0 }).id
end

---@param items PiWorkbenchLocation[]
function M.search(items)
  local snacks = package.loaded.snacks
  if snacks and snacks.picker then
    snacks.picker.pick({
      title = M.title("Matches"),
      preview = "file",
      format = "file",
      items = vim.tbl_map(function(item)
        return {
          file = item.filename,
          pos = { item.lnum, 0 },
          text = item.filename .. ":" .. item.lnum .. " " .. item.text,
          comment = item.text,
        }
      end, items),
    })
  else
    vim.ui.select(items, {
      prompt = "Open match",
      format_item = function(item)
        return item.filename .. ":" .. item.lnum .. " " .. item.text
      end,
    }, function(item)
      if not item then
        return
      end
      local buf = vim.fn.bufadd(item.filename)
      vim.fn.bufload(buf)
      api.nvim_win_set_buf(0, buf)
      api.nvim_win_set_cursor(0, { item.lnum, 0 })
    end)
  end
end

return M
