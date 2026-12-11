local M = {}
local api, uv = vim.api, vim.uv
local availability = require("pi_workbench.availability")
local context = require("pi_workbench.context")
local contract = require("pi_workbench.contract")
local diagnostic = require("pi_workbench.diagnostic")
local history = require("pi_workbench.history")
local pi = require("pi_workbench.pi")
local range = require("pi_workbench.range")
local store = require("pi_workbench.store")
local ui = require("pi_workbench.ui")
local usage_meter = require("pi_workbench.usage")
local state_home = vim.fn.stdpath("state")
local legacy_state = state_home .. "/agent-workbench"
---@type PiWorkbenchConfig
local defaults = {
  pi = "pi",
  rex = "rex",
  timeout_ms = 120000,
  max_files = 6,
  max_attachment_bytes = 96 * 1024,
  max_context_bytes = 256 * 1024,
  max_output_bytes = 256 * 1024,
  history_memory = 30,
  save_drafts = true,
  save_results = false,
  save_source = false,
  excluded_dirs = context.excluded_dirs,
  state_dir = uv.fs_stat(legacy_state) and legacy_state or state_home .. "/pi-workbench",
}
---@type PiWorkbenchConfig, PiModel?
local opts, override
---@type table<string,PiWorkbenchEntry>, table<integer,PiWorkbenchEntry>, table<string,PiWorkbenchEntry>, string[], table<string,PiWorkbenchEntry>, table<integer,boolean>
local active, pending, memory, order, owners, drafts = {}, {}, {}, {}, {}, {}
local cached, timer, frame, setup_done = "", nil, 0, false
M.icons = ui.icons
local pressure = usage_meter.new(ui.notify)
local usage_timer, quota_account, display_root
local usage_segments = {}
local function refresh_segments()
  local a, b = pressure.segments(display_root, quota_account)
  usage_segments = {}
  if a and a.severity > 0 then
    usage_segments[#usage_segments + 1] = a
  end
  if b and b.severity > 0 then
    usage_segments[#usage_segments + 1] = b
  end
end
---@type { state: 'unchecked'|'checking'|'ready'|'failed', error?: string, actual?: PiModel }
local startup = { state = "unchecked" }

local function warn(msg)
  ui.notify(msg, vim.log.levels.WARN)
end
local function root_now()
  return (opts.project_root or context.root)()
end
local function project_dir(root)
  return store.dir(opts.state_dir, root)
end
---@param root string
---@return PiWorkbenchThread?
local function read_thread(root)
  return store.read(project_dir(root) .. "/thread.json")
end
local function model()
  return override or opts.model
end
local function show_model(m)
  return m and ((m.provider or "?") .. "/" .. (m.id or "?")) or "unknown (Pi default before first request)"
end
---@param req PiWorkbenchRequest
local function save(req)
  if opts.private_mode then
    return true
  end
  local ok, err = store.write(project_dir(req.root) .. "/requests/" .. req.id .. ".json", req)
  if not ok then
    warn("History write failed: " .. tostring(err))
  end
  return ok
end

---@param entry PiWorkbenchEntry
local function badge(entry)
  local req = entry.req
  if not entry.target then
    return
  end
  if req.status == "running" then
    range.badge(
      entry.target,
      ui.icons.spinner[frame % #ui.icons.spinner + 1] .. " Pi · " .. entry.phase,
      "DiagnosticInfo"
    )
  elseif req.status == "ready" then
    range.badge(entry.target, ui.icons.ready .. " Edit ready · PiView", "DiagnosticOk")
  elseif req.status == "stale" then
    range.badge(entry.target, ui.icons.warning .. " Stale edit · PiView", "DiagnosticWarn")
  end
end

local function update()
  local running, ready, warning = 0, 0, startup.state == "failed"
  for _, entry in pairs(active) do
    running = running + 1
    if entry.target then
      badge(entry)
    end
  end
  for _, entry in pairs(pending) do
    if entry.req.status == "ready" then
      ready = ready + 1
    end
    if entry.req.status == "stale" then
      warning = true
    end
    badge(entry)
  end
  if order[1] then
    local last = memory[order[1]]
    warning = warning or (last and vim.tbl_contains({ "failed", "invalid", "timeout" }, last.req.status))
  end
  local counts = {}
  if running > 1 then
    counts[#counts + 1] = running .. " running"
  end
  if ready > 0 then
    counts[#counts + 1] = ready .. " ready"
  end
  if warning then
    counts[#counts + 1] = ui.icons.warning
  end
  local function cache_status()
    local dots = running > 0 and (" " .. ui.icons.spinner[frame % #ui.icons.spinner + 1]) or ""
    cached = ui.icons.robot .. dots .. (#counts > 0 and (" · " .. table.concat(counts, " · ")) or "")
  end
  cache_status()
  if running > 0 and not timer then
    frame = 0
    timer = uv.new_timer()
    assert(timer):start(
      100,
      110,
      vim.schedule_wrap(function()
        if timer and next(active) then
          frame = frame + 1
          update()
        end
      end)
    )
  elseif running == 0 and timer then
    timer:stop()
    timer:close()
    timer = nil
  end
  vim.cmd.redrawstatus()
end

local function refresh_quota()
  display_root = root_now()
  local actual = startup.actual
  local next_account = actual and actual.provider
  local before = usage_segments
  quota_account = next_account
  local reader = opts.quota_source or usage_meter.pi_quota
  if reader and actual then
    local ok, windows = pcall(reader, actual)
    pressure.quota(quota_account, ok and type(windows) == "table" and windows or nil)
  end
  refresh_segments()
  if not vim.deep_equal(before, usage_segments) then
    vim.cmd.redrawstatus()
  end
end

function M.lualine_integration()
  local highlights = setmetatable({}, { __mode = "k" })
  return {
    fmt = function(text, component)
      if #usage_segments == 0 then
        return text
      end
      local tokens = highlights[component]
      if not tokens then
        local function color(group, fallback)
          return function()
            local fg = vim.api.nvim_get_hl(0, { name = group, link = false }).fg
            return { fg = fg and ("#%06x"):format(fg) or fallback }
          end
        end
        tokens = {
          component:create_hl(color("DiagnosticWarn", "#e5c07b"), "usage_warn"),
          component:create_hl(color("DiagnosticError", "#e06c75"), "usage_error"),
        }
        highlights[component] = tokens
      end
      local reset = component:get_default_hl()
      for _, segment in ipairs(usage_segments) do
        text = text
          .. " · "
          .. component:format_hl(tokens[segment.severity])
          .. segment.text:gsub("%%", "%%%%")
          .. reset
      end
      return text
    end,
    function()
      return cached
    end,
    cond = function()
      return setup_done and startup.state ~= "unchecked" and startup.state ~= "checking"
    end,
    on_click = function()
      vim.cmd.PiStatus()
    end,
  }
end

local function ready_to_request()
  if startup.state == "ready" then
    return true
  end
  warn(startup.error or "Checking Pi readiness; see :PiStatus")
  return false
end

function M.readiness()
  return vim.deepcopy(startup)
end

---@param entry PiWorkbenchEntry
local function remember(entry)
  local id = entry.req.id
  memory[id] = entry
  table.insert(order, 1, id)
  local count = 0
  for i = #order, 1, -1 do
    local row = memory[order[i]]
    if row and not active[row.req.id] and (not row.target or pending[row.target.buf] ~= row) then
      count = count + 1
    end
  end
  for i = #order, 1, -1 do
    if count <= opts.history_memory then
      break
    end
    local row = memory[order[i]]
    if row and not active[row.req.id] and (not row.target or pending[row.target.buf] ~= row) then
      memory[table.remove(order, i)] = nil
      count = count - 1
    end
  end
end

---@param entry PiWorkbenchEntry
---@param status PiStatus
---@param outcome string
local function end_edit(entry, status, outcome)
  local req = entry.req
  req.status, req.outcome, req.reviewed_at = status, outcome, store.now()
  local t = entry.target
  if t and pending[t.buf] == entry then
    pending[t.buf] = nil
    range.clear(t)
  end
  save(req)
  update()
end

---@param entry PiWorkbenchEntry
---@return PiWorkbenchLocation[]?
local function quickfix_items(entry)
  local root = entry.req.root
  local value = entry.value
  if type(value) ~= "table" or not entry.location_hashes then
    return nil
  end
  ---@cast value PiWorkbenchLocation[]
  for _, item in ipairs(value) do
    local rel = context.relative(root, item.filename)
    if not rel or not context.resolve(root, rel, opts.excluded_dirs) then
      return nil
    end
    local file = context.attachment(root, rel, opts.max_attachment_bytes, opts.excluded_dirs)
    if not file or entry.location_hashes[rel] ~= vim.fn.sha256(file.text) then
      return nil
    end
  end
  return value
end

---@type fun(action: PiWorkbenchAction, target?: PiWorkbenchRange, persistent?: boolean, previous?: PiWorkbenchEntry, recalled?: PiWorkbenchDraft)
local prompt
---@param req PiWorkbenchRequest
local function source_location(req)
  local where = req.origin
  return where and where.start and (where.path .. ":" .. (where.start[1] + 1)) or nil
end

---@param entry PiWorkbenchEntry
local function show_answer(entry, enter)
  local req = entry.req
  local _, win =
    ui.answer(entry.draft or req.draft, entry.value --[[@as string]], enter, entry.selection, source_location(req), {
      inspect = function()
        ui.result("Sent context", entry.sent_message or "Exact payload is no longer in memory.")
      end,
      follow = function()
        if root_now() ~= req.root then
          warn("Return to the original worktree to follow up")
          return
        end
        local recap
        if not req.persistent then
          recap = { question = entry.draft, answer = entry.value, selection = entry.selection, origin = req.origin }
          if #vim.json.encode(recap) > math.floor(opts.max_context_bytes / 2) then
            warn("Previous turn is too large to carry forward; start a fresh Ask")
            return
          end
        end
        local function open(keep)
          if root_now() ~= req.root then
            warn("Worktree changed")
            return
          end
          prompt("ask", nil, req.persistent, nil, {
            thread_id = req.thread_id,
            recap = recap,
            paths = keep and entry.paths or nil,
            origin_buf = entry.origin_buf,
            excerpts = keep and entry.excerpts or nil,
          })
        end
        if #(entry.paths or {}) > 0 then
          vim.ui.select({ "Follow up without reattaching files", "Follow up with the same attachments" }, {
            prompt = req.persistent and "Continue exact Pi thread (prior context stays in thread)"
              or "Carry forward question, answer and selection",
          }, function(choice)
            if choice then
              open(choice == "Follow up with the same attachments")
            end
          end)
        else
          open(false)
        end
      end,
    })
  entry.answer_window = win
end

---@param entry PiWorkbenchEntry
local function view(entry, read_only)
  local req = entry.req
  if entry.value == nil then
    if entry.raw then
      ui.result("Raw", entry.raw)
    else
      ui.result(
        "Request",
        table.concat({
          req.action .. " · " .. req.status,
          req.outcome or "",
          entry.stderr and entry.stderr ~= "" and entry.stderr or "No response text available.",
        }, "\n")
      )
    end
    return
  end
  if req.action == "edit" and entry.original and type(entry.value) == "string" then
    local replacement = entry.value --[[@as string]]
    local live = not read_only and entry.target and pending[entry.target.buf] == entry
    if live and req.status == "ready" then
      local a, _, reason = range.validate(entry.target)
      if not a then
        req.status, req.outcome, entry.reason = "stale", reason, reason
        save(req)
        update()
      end
    end
    ui.review({ req = req, original = entry.original, value = replacement, reason = entry.reason }, live and {
      apply = req.status == "ready" and function()
        if pending[entry.target.buf] ~= entry or req.status ~= "ready" then
          warn("Proposal is no longer active")
          return
        end
        local ok, reason = range.apply(entry.target, replacement)
        if not ok then
          req.status, req.outcome, entry.reason = "stale", tostring(reason), tostring(reason)
          save(req)
          update()
          warn("Apply disabled: " .. tostring(reason))
          return
        end
        end_edit(entry, "applied", "Applied to buffer; not saved")
        return true
      end or nil,
      reject = function()
        if pending[entry.target.buf] == entry then
          end_edit(entry, "rejected", "Proposal rejected")
        end
      end,
      revise = req.status == "ready" and function(diff_excerpt)
        prompt("edit", entry.target, false, entry, { revision = diff_excerpt })
      end or nil,
    } or nil)
  elseif req.action == "ask" then
    if entry.answer_window and api.nvim_win_is_valid(entry.answer_window) then
      api.nvim_set_current_win(entry.answer_window)
      return
    end
    show_answer(entry)
  else
    local items = quickfix_items(entry)
    if not items then
      ui.result("Locations", entry.raw or vim.inspect(entry.value))
      warn("Source changed; showing locations as text only")
      return
    end
    if req.action == "search" then
      ui.search(items)
    else
      if vim.fn.getqflist({ id = 0 }).id ~= entry.qf_id then
        entry.qf_id = ui.qf(items, "Pi Locate · " .. req.id)
      end
      vim.cmd.copen()
    end
  end
end

---@param entry PiWorkbenchEntry
---@param result PiWorkbenchReply
---@param forced? PiStatus
local function finish(entry, result, forced)
  local req, target = entry.req, entry.target
  if active[req.id] ~= entry then
    return
  end -- cancelled/timed-out/duplicate late reply
  active[req.id] = nil
  if entry.deadline then
    entry.deadline:stop()
    entry.deadline:close()
    entry.deadline = nil
  end
  req.finished = store.now()
  req.latency_ms, req.ttft_ms, req.compacted =
    result.latency_ms or (uv.hrtime() - entry.clock) / 1e6, result.ttft_ms, result.compacted
  req.assistant_timestamp, req.usage, req.stats = result.assistant_timestamp, result.usage, result.stats
  if result.stream_ms and result.stream_ms > 0 and req.usage and type(req.usage.output) == "number" then
    req.output_rate = req.usage.output * 1000 / result.stream_ms
  end
  entry.raw, entry.stderr = result.raw, result.stderr
  if result.error then
    req.status, req.outcome = forced or "failed", result.error
  else
    local parsed, err = contract.validate(req, result.raw, entry.attachments, opts)
    if parsed == nil then
      req.status, req.outcome = "invalid", err
    else
      entry.value = parsed
      if req.action == "edit" and target and type(parsed) == "string" then
        local a, _, reason = range.validate(target)
        req.status, req.outcome = a and "ready" or "stale", a and "Awaiting review" or reason
        entry.reason = not a and reason or nil
      elseif req.action == "ask" and type(parsed) == "string" then
        req.status, req.outcome = "complete", "Answer available"
        if
          not vim.g.pi_workbench_disable_auto_float
          and api.nvim_get_current_buf() == entry.origin_buf
          and vim.fn.mode() == "n"
        then
          show_answer(entry, false)
        end
      elseif type(parsed) == "table" then
        entry.location_hashes = {}
        for _, f in ipairs(entry.attachments) do
          local real = context.resolve(req.root, f.path, opts.excluded_dirs)
          local rel = real and context.relative(req.root, real)
          if rel then
            entry.location_hashes[rel] = vim.fn.sha256(f.text)
          end
        end
        req.status, req.outcome = "complete", #parsed .. " validated locations"
        if req.action == "locate" then
          entry.qf_id = ui.qf(parsed, "Pi Locate · " .. req.id)
        end
      end
    end
  end
  if target and req.status ~= "ready" and req.status ~= "stale" and pending[target.buf] == entry then
    pending[target.buf] = nil
    range.clear(target)
  end
  if opts.save_results and not req.persistent then
    if req.action == "edit" then
      if type(entry.value) == "string" then
        req.saved_output = entry.value --[[@as string]]
      end
    else
      req.saved_result = entry.raw
    end
    req.location_hashes = entry.location_hashes
  end
  if opts.save_source and req.action == "edit" and entry.original and type(entry.value) == "string" then
    req.saved_edit = {
      original = entry.original,
      replacement = entry.value --[[@as string]],
    }
  end
  entry.attachments = nil
  save(req)
  update()
  if req.status == "ready" then
    ui.notify("Edit ready · PiView to review")
  elseif req.status == "stale" then
    warn("Edit is stale · PiView to inspect")
  elseif req.status == "complete" then
    ui.notify(req.outcome .. " · PiView to open")
  elseif req.status == "cancelled" then
    ui.notify("Request cancelled")
  else
    warn(req.outcome .. " · PiView for details")
  end
end

---@param entry PiWorkbenchEntry
---@param status PiStatus
---@param reason string
local function cancel(entry, status, reason)
  if entry.stop then
    entry.stop(reason)
  end
  finish(entry, { error = reason }, status)
end

---@param prepared PiWorkbenchPrepared
local function begin(prepared)
  local req, target = prepared.req, prepared.target
  local thread, release
  if req.persistent then
    local err
    release, err = store.lock(project_dir(req.root))
    if not release then
      warn(err)
      return
    end
    thread = read_thread(req.root)
    if prepared.thread_id and (not thread or prepared.thread_id ~= thread.id) then
      release()
      warn("The selected project thread changed; no prompt sent")
      return
    end
    if thread and (thread.promoted or not store.exact_thread(thread, req.root)) then
      release()
      warn(
        thread.promoted and "Thread was promoted; continue in Rex"
          or "Exact Pi thread is unavailable; no new session started"
      )
      return
    end
  end
  if prepared.previous then
    prepared.previous.req.status, prepared.previous.req.outcome = "superseded", "Revision requested"
    save(prepared.previous.req)
  end
  local entry = {
    req = req,
    target = target,
    original = target and target.original,
    origin_buf = prepared.origin_buf,
    clock = uv.hrtime(),
    phase = "Starting",
    attachments = prepared.files,
    paths = prepared.paths,
    selection = prepared.selection,
    draft = prepared.draft,
    sent_message = prepared.message,
    excerpts = prepared.excerpts,
  }
  active[req.id] = entry
  if target then
    pending[target.buf] = entry
  end
  if release then
    owners[req.root] = entry
  end
  remember(entry)
  save(req)
  update()
  entry.deadline = vim.defer_fn(function()
    entry.deadline = nil
    cancel(entry, "timeout", "Request timed out")
  end, opts.timeout_ms)
  local function on_exit()
    if release then
      release()
      release = nil
    end
    if owners[req.root] == entry then
      owners[req.root] = nil
    end
  end
  local rpc_done = false
  entry.stop = pi.run({
    root = req.root,
    id = req.id,
    bin = opts.pi,
    persistent = req.persistent,
    thread = thread,
    prompt = prepared.message,
    model = model(),
    thinking = opts.thinking,
    max_output_bytes = opts.max_output_bytes,
  }, {
    on_exit = function()
      entry.exited = true
    end,
    on_state = function(state)
      if active[req.id] ~= entry then
        return nil, "Request no longer active"
      end
      req.model = state.model and { provider = state.model.provider, id = state.model.id }
      req.thinking = state.thinkingLevel
      req.session_id = state.sessionId
      if req.persistent then
        req.thread_id = state.sessionId
        entry.native = { id = state.sessionId, file = state.sessionFile, root = req.root }
      end
      if not save(req) and req.persistent then
        return nil, "Cannot record native session ID"
      end
      return true
    end,
    context = function(sample)
      if active[req.id] ~= entry then
        return
      end
      pressure.context(req.root, req.thread_id or req.id, sample, not req.persistent)
      refresh_segments()
      vim.cmd.redrawstatus()
    end,
    phase = function(phase)
      if active[req.id] == entry then
        entry.phase = phase
        update()
      end
    end,
    done = function(result)
      if rpc_done or not entry.exited then
        return
      end
      rpc_done = true
      if req.persistent and entry.native and store.exact_thread(entry.native, req.root) then
        -- Persist the pointer before another editor can take the worktree lock.
        local ok, err = store.write(project_dir(req.root) .. "/thread.json", entry.native)
        if not ok then
          warn("Cannot store thread: " .. tostring(err))
        end
      end
      on_exit()
      finish(entry, result)
    end,
  })
end

---@param b integer
---@param target PiWorkbenchRange?
---@param root string
---@return PiWorkbenchOrigin?
local function origin(b, target, root)
  local path = target and target.file or api.nvim_buf_get_name(b)
  local buf = target and target.buf or b
  if not api.nvim_buf_is_loaded(buf) then
    return nil
  end
  local a, last
  if target then
    a, last = target.a, target.b
    if target.mark and not target.insertion then
      a, last = range.position(target)
    end
  end
  local value = {
    path = path ~= "" and (context.relative(root, path) or path) or "[No Name]",
    kind = target
        and (target.insertion and "cursor location" or (vim.bo[buf].modified and "unsaved buffer snapshot" or "buffer selection snapshot"))
      or "origin only",
    insertion = target and target.insertion or nil,
    changedtick = api.nvim_buf_get_changedtick(buf),
    start = a,
    ["end"] = last,
    linewise = target and target.linewise or nil,
  }
  return value
end

prompt = function(action, target, persistent, previous, recalled)
  if not ready_to_request() or (persistent and opts.private_mode) then
    if target and not previous then
      range.clear(target)
    end
    if persistent and opts.private_mode then
      warn("Private mode cannot create a persistent Pi thread")
    end
    return
  end
  local root = previous and previous.req.root or root_now()
  if not root then
    if target and not previous then
      range.clear(target)
    end
    warn("No canonical project root")
    return
  end
  if persistent and not opts.allow_non_git_projects and not uv.fs_stat(root .. "/.git") then
    warn("Project Ask needs a Git worktree (or allow_non_git_projects = true)")
    return
  end
  local origin_buf = target and target.buf or (recalled and recalled.origin_buf) or api.nvim_get_current_buf()
  if action == "edit" then
    if drafts[origin_buf] or (pending[origin_buf] and pending[origin_buf] ~= previous) then
      if not previous then
        range.clear(target)
      end
      warn("One edit per buffer · PiView or PiCancel")
      return
    end
    drafts[origin_buf] = true
  end
  local problem = previous and previous.req.diagnostic or (recalled and recalled.diagnostic)
  local labels = {
    edit = problem and "Fix diagnostic" or "Edit",
    ask = persistent and "Project Ask" or "Ask",
    locate = "Locate",
    search = "Find",
  }
  local source = previous or recalled or {}
  local recap = recalled and recalled.recap
  local revision = recalled and recalled.revision
  local excerpts = vim.deepcopy(source.excerpts or {})
  local cursor = target and target.a
    or (origin_buf == api.nvim_get_current_buf() and vim.api.nvim_win_get_cursor(0) or { 1, 0 })
  local row = target and cursor[1] or cursor[1] - 1
  local col = cursor[2]
  local from = origin(origin_buf, target, root)
  local location = from and from.path or "[buffer]"
  if from and from.start and from["end"] then
    location = ("%s:%d–%d"):format(location, from.start[1] + 1, from["end"][1] + 1)
  end
  local details = {
    "Origin: " .. location .. (from and (" · " .. from.kind) or ""),
    "Worktree: " .. vim.fn.fnamemodify(root, ":~"),
    "Model: " .. show_model(model() or startup.actual),
  }
  if problem then
    details[#details + 1] = diagnostic.label(problem) .. ": " .. diagnostic.first_line(problem)
    details[#details + 1] =
      "The fix can change only diagnostic lines; up to 5 nearby lines per side are sent as context."
  end
  if recap then
    details[#details + 1] = "Carries forward: previous question, answer and selection"
  end
  if revision then
    details[#details + 1] = "Revision includes the selected diff excerpt"
  end
  ui.prompt(labels[action], {
    details = details,
    root = root,
    excluded = opts.excluded_dirs,
    file_picker_options = opts.file_picker_options,
    max_files = opts.max_files,
    draft = revision and "" or source.draft,
    excerpt = (action == "ask" or action == "edit") and function(kind, callback)
      context.excerpt(
        kind,
        root,
        origin_buf,
        row,
        col,
        opts.max_attachment_bytes,
        opts.excluded_dirs,
        function(file, err)
          if not file then
            warn(err or "No excerpt at the original cursor")
            return
          end
          excerpts[file.path] = file
          callback(file.path, file.text)
        end
      )
    end or nil,
    paths = source.paths,
    open_buffers = function()
      return context.open_buffers(root, opts.excluded_dirs)
    end,
    describe = function(path)
      if excerpts[path] then
        return excerpts[path].kind .. " · " .. excerpts[path].bytes .. " B"
      end
      if path == context.diagnostics_ref then
        return "project diagnostic snapshot (no source text)"
      end
      local f = context.attachment(root, path, opts.max_attachment_bytes, opts.excluded_dirs)
      return f and (f.kind .. " · " .. f.bytes .. " B") or "unavailable"
    end,
    cancel = function()
      if action == "edit" then
        drafts[origin_buf] = nil
        if not previous then
          range.clear(target)
        end
      end
    end,
    prepare = function(draft, paths)
      if startup.state ~= "ready" then
        return nil, startup.error or "Pi check in progress"
      end
      if action == "edit" then
        local ok, _, reason = range.validate(target)
        if not ok then
          return nil, reason
        end
      end
      if persistent and (owners[root] or (read_thread(root) or {}).promoted) then
        return nil, "Project thread is busy or has been handed off"
      end
      if (action == "locate" or action == "search") and #paths == 0 then
        return nil, "Attach project files with @ first"
      end
      local files, refs, size, selected_excerpts = {}, {}, #draft, {}
      for _, path in ipairs(paths) do
        local file, err
        if excerpts[path] then
          file = excerpts[path]
          selected_excerpts[path] = file
        elseif path == context.diagnostics_ref then
          file, err = context.diagnostics(root, opts.max_attachment_bytes, opts.excluded_dirs)
        else
          file, err = context.attachment(root, path, opts.max_attachment_bytes, opts.excluded_dirs)
        end
        if not file then
          return nil, err
        end
        files[#files + 1] = file
        refs[#refs + 1] = { path = file.path, kind = file.kind, bytes = file.bytes, changedtick = file.changedtick }
        size = size + file.bytes
      end
      local where = origin(origin_buf, target, root)
      local selection = target and not target.insertion and table.concat(target.original, "\n") or nil
      size = size + (selection and #selection or 0) + (previous and #previous.value or 0)
      size = size + (recap and #vim.json.encode(recap) or 0) + (revision and #revision or 0)
      local surrounding_code
      if problem and where and where.start and where["end"] then
        surrounding_code = diagnostic.surroundings(origin_buf, where.start[1], where["end"][1])
        size = size + #vim.json.encode(problem) + #vim.json.encode(surrounding_code)
      end
      if size > opts.max_context_bytes then
        return nil, "Prompt and context exceed byte limit"
      end
      local req = {
        version = 1,
        id = store.id(),
        action = action,
        persistent = persistent or nil,
        root = root,
        started = store.now(),
        started_us = store.timestamp_us(),
        status = "running",
        origin = where,
        diagnostic = problem,
        attachments = refs,
        draft = opts.save_drafts and draft or nil,
        context_bytes = size,
        saved_selection = opts.save_selection and selection or nil,
      }
      local message = contract.prompt(req, {
        instruction = draft,
        selection = selection,
        origin = target and where or nil,
        diagnostic = problem,
        surrounding_code = surrounding_code,
        attachments = files,
        previous_proposal = previous and previous.value or nil,
        follow_up_context = recap,
        revision_excerpt = revision,
      })
      return {
        req = req,
        target = action == "edit" and target or nil,
        message = message,
        files = files,
        paths = paths,
        excerpts = selected_excerpts,
        selection = selection,
        previous = previous,
        thread_id = source.thread_id,
        draft = draft,
        origin_buf = origin_buf,
      }
    end,
    submit = function(prepared)
      drafts[origin_buf] = nil
      begin(prepared)
    end,
  })
end

local function latest(root)
  for _, id in ipairs(order) do
    if memory[id].req.root == root then
      return memory[id]
    end
  end
end

function M.edit()
  if not ready_to_request() then
    return
  end
  local mode = vim.fn.mode()
  if mode ~= "v" and mode ~= "V" and mode ~= "\22" then
    local target, err = range.cursor(true)
    if target then
      prompt("edit", target, false)
    else
      warn(err)
    end
    return
  end
  local t, err = range.visual(true)
  if not t then
    warn(err)
    return
  end
  vim.cmd.normal({ args = { "\27" }, bang = true })
  prompt("edit", t, false)
end

function M.fix()
  if not ready_to_request() then
    return
  end
  local buf = api.nvim_get_current_buf()
  if vim.bo[buf].buftype ~= "" or not vim.bo[buf].modifiable then
    warn("Use PiFix in an editable file buffer")
    return
  end
  local cursor = api.nvim_win_get_cursor(0)
  local matches = diagnostic.at_cursor(buf, cursor[1] - 1, cursor[2])
  if #matches == 0 then
    warn("No diagnostic under the cursor · jump with [d or ]d")
    return
  end
  local tick, win = api.nvim_buf_get_changedtick(buf), api.nvim_get_current_win()
  local function open(picked)
    if not picked then
      return
    end
    if
      api.nvim_get_current_win() ~= win
      or api.nvim_get_current_buf() ~= buf
      or api.nvim_buf_get_changedtick(buf) ~= tick
    then
      warn("Buffer changed while choosing a diagnostic; run PiFix again")
      return
    end
    local snapshot = diagnostic.snapshot(picked)
    local target, err = diagnostic.target(buf, snapshot)
    if target then
      prompt("edit", target, false, nil, { diagnostic = snapshot })
    else
      warn(err)
    end
  end
  if #matches == 1 then
    open(matches[1])
  else
    vim.ui.select(matches, {
      prompt = "Fix which diagnostic?",
      format_item = function(d)
        return diagnostic.label(d) .. ": " .. diagnostic.first_line(d)
      end,
    }, open)
  end
end

function M.ask(mode)
  if not ready_to_request() then
    return
  end
  if mode == "project" then
    prompt("ask", nil, true)
    return
  end
  if mode == "cursor" then
    local target, err = range.cursor(false)
    if target then
      prompt("ask", target, false)
    else
      warn(err)
    end
    return
  end
  local t, err = range.visual(false)
  if not t then
    warn(err)
    return
  end
  vim.cmd.normal({ args = { "\27" }, bang = true })
  prompt("ask", t, false)
end

function M.locate()
  prompt("locate")
end
function M.search()
  prompt("search")
end

function M.view()
  local root = root_now()
  local entry = pending[api.nvim_get_current_buf()] or (root and latest(root))
  if not entry then
    ui.notify("No recent result · see PiHistory")
    return
  end
  if active[entry.req.id] then
    ui.notify(entry.phase .. " · PiCancel to stop")
    return
  end
  view(entry)
end

function M.cancel()
  local root = root_now()
  local entry = pending[api.nvim_get_current_buf()]
  if entry and active[entry.req.id] then
    cancel(entry, "cancelled", "Cancelled by editor")
    return
  end
  if entry then
    end_edit(entry, "rejected", "Proposal dismissed")
    return
  end
  for _, id in ipairs(order) do
    entry = active[id]
    if entry and entry.req.root == root then
      cancel(entry, "cancelled", "Cancelled by editor")
      return
    end
  end
  ui.notify("No active request")
end

---@param req PiWorkbenchRequest
local function history_text(req)
  local output, input
  if req.thread_id and not memory[req.id] then
    local thread = read_thread(req.root)
    if thread and thread.id == req.thread_id then
      output, input = store.native_answer(thread, req)
    end
  end
  return history.render(req, memory[req.id], input, output)
end

---@param req PiWorkbenchRequest
local function show_history(req)
  ui.result("Request", history_text(req), "markdown")
end

function M.history()
  local root = root_now()
  if not root then
    return
  end
  local records = store.history(project_dir(root), root)
  local function summary(req)
    return ("%s  %s · %s · %s · %s  %s"):format(
      req.started,
      req.diagnostic and "fix diagnostic" or req.action,
      req.model and show_model(req.model) or "Pi",
      req.latency_ms and ("%.1fs"):format(req.latency_ms / 1000) or "–",
      req.outcome or req.status,
      req.draft and req.draft:match("^[^\n]*"):sub(1, 80) or ""
    )
  end
  local function recall(req)
    if root_now() ~= root then
      warn("Worktree changed; reopen history there")
      return
    end
    if not req.draft then
      warn("No saved draft")
      return
    end
    local paths = vim.tbl_map(function(ref)
      return ref.path
    end, req.attachments or {})
    local draft = { draft = req.draft, paths = paths }
    if req.action == "edit" then
      -- There is no persisted live range. Only provide text to copy into a new selection's prompt.
      ui.result("Draft", req.draft)
    elseif req.action == "ask" and not req.persistent then
      ui.result("Draft", req.draft)
    else
      prompt(req.action, nil, req.persistent, nil, draft)
    end
  end
  local thread = read_thread(root)
  local function resume()
    if not thread or thread.promoted or not store.exact_thread(thread, root) then
      warn("Exact thread unavailable to the editor")
      return
    end
    if root_now() ~= root then
      warn("Worktree changed; reopen history there")
      return
    end
    prompt("ask", nil, true, nil, { thread_id = thread.id })
  end
  local snacks = package.loaded.snacks
  if snacks and snacks.picker then
    local items = vim.tbl_map(function(req)
      return { text = "Recent · " .. summary(req), req = req }
    end, records)
    if thread then
      table.insert(items, 1, {
        text = "Thread · Project Ask · Pi · " .. thread.id .. (thread.promoted and " · Rex" or ""),
        preview = {
          text = "# Project Ask\n\n**Pi session:** `"
            .. thread.id
            .. "`\n\n"
            .. (thread.promoted and "Handed off to Rex." or "Press Enter to resume this thread."),
          ft = "markdown",
        },
      })
    end
    snacks.picker.pick({
      title = ui.title("History"),
      format = "text",
      items = items,
      preview = function(ctx)
        local item = ctx.item
        if item.req then
          item.preview = { text = history_text(item.req), ft = "markdown" }
        end
        require("snacks.picker.preview").preview(ctx)
      end,
      win = { input = { keys = { ["<C-r>"] = { "recall_pi_draft", mode = { "n", "i" } } } } },
      actions = {
        recall_pi_draft = function(picker, item)
          picker:close()
          if item and item.req then
            vim.schedule(function()
              recall(item.req)
            end)
          end
        end,
      },
      confirm = function(picker, item)
        picker:close()
        if item then
          vim.schedule(function()
            if item.req then
              show_history(item.req)
            else
              resume()
            end
          end)
        end
      end,
    })
  else
    local items = vim.tbl_map(function(req)
      return { req = req, text = summary(req) }
    end, records)
    if thread then
      table.insert(items, 1, { text = "Thread · Project Ask · Pi · " .. thread.id })
    end
    vim.ui.select(items, {
      prompt = "Pi history",
      format_item = function(item)
        return item.text
      end,
    }, function(item)
      if not item then
        return
      end
      local req = item.req
      if not req then
        resume()
        return
      end
      vim.ui.select({ "View", "Recall draft" }, { prompt = "History action" }, function(choice)
        if choice == "View" then
          show_history(req)
        elseif choice == "Recall draft" then
          recall(req)
        end
      end)
    end)
  end
end

local function val(v)
  if v == nil or v == vim.NIL then
    return "unknown"
  end
  if type(v) == "number" then
    return ("%.3f"):format(v):gsub("0+$", ""):gsub("%.$", "")
  end
  return tostring(v)
end

local function status_lines(root)
  local lines = { "", " Pi" }
  local function row(key, value, suffix)
    lines[#lines + 1] = ("  %-22s %s%s"):format(
      key .. ":",
      val(value),
      value ~= nil and value ~= vim.NIL and (suffix or "") or ""
    )
  end
  local function section(name)
    lines[#lines + 1] = ""
    lines[#lines + 1] = name
  end
  local records = root and store.history(project_dir(root), root) or {}
  local thread = root and read_thread(root)
  local last = records[1]
  local measured, issue
  for _, req in ipairs(records) do
    if vim.tbl_contains({ "failed", "cancelled", "timeout", "invalid" }, req.status) then
      issue = req
      break
    end
  end
  for _, req in ipairs(records) do
    if req.stats or req.usage then
      measured = req
      break
    end
  end
  local live, ready, stale = 0, 0, 0
  local threads = {}
  if thread then
    threads[thread.id] = true
  end
  for _, req in ipairs(records) do
    if req.thread_id then
      threads[req.thread_id] = true
    end
  end
  for _, e in pairs(active) do
    if e.req.root == root then
      live = live + 1
    end
  end
  for _, e in pairs(pending) do
    if e.req.root == root and (e.req.status == "ready" or e.req.status == "stale") then
      if range.validate(e.target) and e.req.status == "ready" then
        ready = ready + 1
      else
        stale = stale + 1
      end
    end
  end
  row("Readiness", startup.state, startup.error and (" · " .. startup.error) or "")
  row("Validated model", startup.actual and show_model(startup.actual))
  row("Pi executable", opts.pi, vim.fn.executable(opts.pi) == 1 and " · OK" or " · WARN: not executable")
  row("Configured model", show_model(opts.model))
  row("Editor override", override and show_model(override) or "none")
  row("Latest actual model", last and last.model and show_model(last.model))
  row("Thinking (requested)", opts.thinking or "Pi default")
  row("Thinking (last turn)", last and last.thinking)
  section("Project")
  row("Worktree", root)
  row("Native thread", thread and thread.id, thread and thread.promoted and " · Rex owns handoff" or "")
  row("Threads / requests", vim.tbl_count(threads) .. " / " .. #records)
  row("Running / ready / stale", ("%d / %d / %d"):format(live, ready, stale))
  section("Context")
  row("Latest explicit context", last and last.context_bytes, " bytes")
  for _, item in ipairs(last and last.attachments or {}) do
    row("Attachment", item.path .. " · " .. item.kind .. " · " .. item.bytes .. " B")
  end
  local compacted
  for _, req in ipairs(records) do
    if req.compacted then
      compacted = req.compacted
      break
    end
  end
  row("Last compaction event", compacted)
  local stats = measured and measured.stats or {}
  local ctx = type(stats.contextUsage) == "table" and stats.contextUsage or {}
  row("Context (Pi estimate)", ctx.tokens, " tokens")
  row("Context window", ctx.contextWindow, " tokens")
  row("Context used (estimate)", ctx.percent, "%")
  local _, quota = pressure.segments(root, quota_account)
  row(
    "Provider quota",
    quota
      and (
        ("%g%% remaining%s%s"):format(
          100 - quota.used,
          quota.limited and " · rate-limited !" or "",
          quota.detail and (" · " .. quota.detail) or ""
        )
      )
  )
  local function tokens(name, usage, cost)
    section(name)
    for _, key in ipairs({ "input", "output", "cacheRead", "cacheWrite" }) do
      row(key, usage[key], " tokens")
    end
    row("Total", usage.total or usage.totalTokens, " tokens")
    row("Cost (Pi reported)", cost, " USD")
  end
  local usage = measured and measured.usage or {}
  tokens("Usage · most recent measured turn", usage, type(usage.cost) == "table" and usage.cost.total or nil)
  tokens("Usage · snapshot of that Pi session", stats.tokens or {}, stats.cost)
  row("Metrics request", measured and measured.id)
  section("Performance · latest request")
  row("First visible delta", last and last.ttft_ms, " ms from submission")
  row("Latency", last and last.latency_ms, " ms")
  row("Estimated output rate", last and last.output_rate, " tokens/s over visible stream")
  row("Last error / cancel", issue and (issue.status .. " · " .. (issue.outcome or "unknown")))
  section("Latest request")
  if last then
    row("Request", last.id .. " · " .. (last.diagnostic and "fix diagnostic" or last.action))
    row("Started / finished", last.started .. " / " .. (last.finished or "unknown"))
    row(
      "Origin",
      last.origin and last.origin.path,
      last.origin and last.origin.start and (":" .. (last.origin.start[1] + 1) .. "–" .. (last.origin["end"][1] + 1))
        or ""
    )
    row("Status", last.status .. " · " .. (last.outcome or "in flight or interrupted"))
  else
    row("Request", "none")
  end
  lines[#lines + 1] = ""
  return lines
end

local function status_indicator()
  if startup.state == "failed" then
    return ui.icons.warning .. " WARN", "DiagnosticWarn"
  end
  if startup.state ~= "ready" then
    return "Checking", "DiagnosticInfo"
  end
  return ui.icons.ready .. " Ready", "DiagnosticOk"
end

function M.status()
  local root = root_now()
  local function refresh()
    local mark, hl = status_indicator()
    return status_lines(root), mark, hl
  end
  local lines, mark, hl = refresh()
  ui.status(mark, hl, lines, refresh, M.history, function()
    local req = root and store.history(project_dir(root), root)[1]
    local entry = root and latest(root)
    if entry and (opts.private_mode or not req) then
      req = entry.req
    end
    if req then
      show_history(req)
    else
      ui.notify("No request in this worktree")
    end
  end)
end

local function command(argv, cb)
  local ok, err = pcall(
    vim.system,
    argv,
    { text = true, timeout = 5000 },
    vim.schedule_wrap(function(res)
      if res.code ~= 0 then
        cb(nil, res.stderr ~= "" and res.stderr or ("exit " .. res.code))
        return
      end
      local decoded, data = pcall(vim.json.decode, res.stdout or "")
      if decoded and type(data) == "table" then
        cb(data)
      else
        cb(nil, "invalid Rex JSON")
      end
    end)
  )
  if not ok then
    cb(nil, tostring(err))
  end
end

local function rex_target(cb)
  if vim.env.REX_BLOCK and vim.env.REX_BLOCK ~= "" then
    command({
      opts.rex,
      "api",
      "call",
      "target.resolve",
      vim.json.encode({ kinds = { "session" }, queries = { vim.env.REX_BLOCK } }),
    }, function(data, err)
      local first = data and data.results and data.results[1]
      cb(first and first.target and first.target.session_id, err)
    end)
  else
    command({ opts.rex, "whoami", "--json" }, function(data, err)
      cb(data and data.session_id, err)
    end)
  end
end

function M.promote()
  if not ready_to_request() then
    return
  end
  local root = root_now()
  if not root then
    return
  end
  if vim.fn.executable(opts.rex) == 0 or vim.fn.executable(opts.pi) == 0 then
    warn("Rex and Pi must be installed to promote")
    return
  end
  local thread = read_thread(root)
  if not thread or thread.promoted or not store.exact_thread(thread, root) then
    warn("No exact unpromoted Pi thread in this worktree")
    return
  end
  vim.ui.select({ "Hand off to Rex", "Cancel" }, {
    prompt = ("Promote Pi thread %s at %s to a new Rex tab with normal Pi permissions (tools, writes, extensions)? Active turns will stop."):format(
      thread.id,
      root
    ),
  }, function(choice)
    if choice ~= "Hand off to Rex" then
      return
    end
    local current = owners[root]
    if current and active[current.req.id] then
      cancel(current, "cancelled", "Cancelled for Rex handoff")
    end
    local deadline = uv.hrtime() + 5e9
    local function handoff()
      if owners[root] then
        if uv.hrtime() > deadline then
          warn("Pi RPC still owns the thread; no Rex tab opened")
        else
          vim.defer_fn(handoff, 80)
        end
        return
      end
      local release, err = store.lock(project_dir(root))
      if not release then
        warn(err)
        return
      end
      local exact = read_thread(root)
      if not exact or exact.id ~= thread.id or exact.promoted or not store.exact_thread(exact, root) then
        release()
        warn("Thread changed; no Rex tab opened")
        return
      end
      rex_target(function(session, resolve_err)
        if type(session) ~= "string" or session == "" then
          release()
          warn("Cannot resolve Rex session: " .. tostring(resolve_err or "not connected"))
          return
        end
        if not store.exact_thread(exact, root) then
          release()
          warn("Pi session disappeared")
          return
        end
        exact.promoted = store.now()
        local ok, write_err = store.write(project_dir(root) .. "/thread.json", exact)
        if not ok then
          release()
          warn("Cannot record handoff: " .. tostring(write_err))
          return
        end
        command({
          opts.rex,
          "window",
          "new",
          "-s",
          session,
          "--cwd",
          root,
          "--keep-open",
          "--shell",
          "none",
          "--json",
          "Pi Workbench",
          "--",
          vim.fn.exepath(opts.pi),
          "--session-dir",
          vim.fs.dirname(exact.file),
          "--session",
          exact.id,
        }, function(created, spawn_err)
          release()
          if created then
            ui.notify("Exact Pi thread handed off to Rex")
          else
            warn(
              "Rex handoff could not be confirmed; editor remains detached to avoid two writers: "
                .. tostring(spawn_err)
            )
          end
        end)
      end)
    end
    handoff()
  end)
end

---@param candidate PiModel?
---@param done fun(ok: boolean)?
local function check_pi(candidate, done)
  startup.state, startup.error, startup.actual = "checking", nil, nil
  local function checked(reply)
    startup.state = reply.error and "failed" or "ready"
    local actual = reply.state and reply.state.model
    startup.error, startup.actual = reply.error, actual and { provider = actual.provider, id = actual.id }
    refresh_quota()
    if reply.error then
      warn(reply.error)
    end
    update()
    if done then
      done(not reply.error)
    end
  end
  if vim.fn.executable(opts.pi) ~= 1 then
    checked({ error = "Pi is not executable: " .. opts.pi })
    return
  end
  update()
  availability.probe(opts, candidate, checked)
end

---@param next_model PiModel?
local function set_override(next_model)
  if startup.state == "checking" then
    warn("Pi check already in progress")
    return
  end
  local previous = startup.state == "ready" and vim.deepcopy(startup)
  check_pi(next_model or opts.model, function(ok)
    if not ok then
      if previous then
        startup = previous
        update()
      end
      return
    end
    local written, err = store.write(opts.state_dir .. "/model.json", next_model or { reset = true })
    if not written then
      warn("Could not save model override: " .. tostring(err))
      check_pi(model())
      return
    end
    override = next_model
    ui.notify("Editor model: " .. show_model(model() or startup.actual))
  end)
end

local function model_command(arg)
  if arg == "reset" then
    set_override(nil)
    return
  end
  if arg ~= "" then
    local provider, id = arg:match("^([%w._-]+)/([^%s%c]+)$")
    if provider and id then
      set_override({ provider = provider, id = id })
    else
      warn("Usage: :PiModel [provider/model | reset]")
    end
    return
  end
  if vim.fn.executable(opts.pi) ~= 1 then
    ui.notify("Editor model: " .. show_model(model() or startup.actual))
    return
  end
  availability.probe(opts, nil, function(reply)
    if reply.error then
      warn(reply.error)
      return
    end
    local models = reply.models or {}
    table.sort(models, function(a, b)
      return show_model(a) < show_model(b)
    end)
    vim.ui.select(models, { prompt = "Pi model (editor only)", format_item = show_model }, function(picked)
      if picked then
        set_override(picked)
      end
    end)
  end, true)
end

---@param configured PiWorkbenchOpts
---@return string?
local function invalid_configuration(configured)
  local m = configured.model
  if type(m) == "string" then
    if m == "" or type(configured.provider) ~= "string" or configured.provider == "" then
      return "Pi Workbench needs a nonempty provider and model"
    end
  elseif type(m) == "table" then
    if type(m.provider) ~= "string" or type(m.id) ~= "string" or m.provider == "" or m.id == "" then
      return "Pi Workbench model needs a nonempty provider and id"
    end
    if configured.provider and configured.provider ~= m.provider then
      return "Pi Workbench provider conflicts with model.provider"
    end
  elseif m ~= nil or configured.provider ~= nil then
    return "Pi Workbench needs both provider and model"
  end
end

---@param config? PiWorkbenchOpts
function M.setup(config)
  if setup_done then
    return
  end
  local configured = config or {}
  opts = vim.tbl_extend("force", defaults, configured)
  local problem = invalid_configuration(configured)
  if not problem and vim.fn.executable(opts.pi) ~= 1 then
    problem = "Pi is not executable: " .. opts.pi
  end
  if problem then
    startup.state, startup.error = "failed", problem
    warn(problem)
    return false, problem -- Do not register commands or start a subprocess.
  end
  if type(configured.model) == "string" then
    opts.model = { provider = assert(configured.provider), id = configured.model }
  end
  local saved = store.read(opts.state_dir .. "/model.json")
  override = saved and type(saved.provider) == "string" and type(saved.id) == "string" and saved or nil
  local commands = {
    PiFix = M.fix,
    PiLocate = M.locate,
    PiSearch = M.search,
    PiView = M.view,
    PiHistory = M.history,
    PiStatus = M.status,
    PiCancel = M.cancel,
    PiPromote = M.promote,
  }
  for name, callback in pairs(commands) do
    api.nvim_create_user_command(name, callback, {})
  end
  api.nvim_create_user_command("PiEdit", function(args)
    if args.range == 0 then
      M.edit()
      return
    end
    local target, err = range.lines(args.line1, args.line2, true)
    if target then
      prompt("edit", target, false)
    else
      warn(err)
    end
  end, { range = true, desc = "Edit a line range with Pi Workbench" })
  api.nvim_create_user_command("PiAsk", function(args)
    if args.range > 0 then
      if args.args == "project" then
        warn("Project Ask does not accept a line range; use @ to attach files")
        return
      end
      local target, err = range.lines(args.line1, args.line2, false)
      if target then
        prompt("ask", target, false)
      else
        warn(err)
      end
    elseif args.args == "cursor" then
      M.ask("cursor")
    elseif args.args == "" or args.args == "project" then
      M.ask("project")
    else
      warn("Use :PiAsk project, :PiAsk cursor, or give :PiAsk a line range")
    end
  end, {
    range = true,
    nargs = "?",
    complete = function()
      return { "project", "cursor" }
    end,
  })
  api.nvim_create_user_command("PiCheck", function()
    if startup.state == "checking" then
      warn("Pi check already in progress")
      return
    end
    check_pi(model(), function(ok)
      if ok then
        ui.notify("Pi ready: " .. show_model(startup.actual or model()))
      end
    end)
  end, { desc = "Recheck Pi readiness" })
  api.nvim_create_user_command("PiModel", function(args)
    model_command(args.args)
  end, { nargs = "?" })
  local group = api.nvim_create_augroup("PiWorkbench", { clear = true })
  api.nvim_create_autocmd({ "DirChanged", "FocusGained" }, { group = group, callback = refresh_quota })
  usage_timer = uv.new_timer()
  if usage_timer then
    usage_timer:start(2000, 2000, vim.schedule_wrap(refresh_quota))
  end
  api.nvim_create_autocmd("VimLeavePre", {
    group = group,
    callback = function()
      if usage_timer then
        usage_timer:stop()
        usage_timer:close()
        usage_timer = nil
      end
      -- Stop new output on shutdown and drain Pi's stdin/exit while Neovim owns the locks.
      for _, e in ipairs(vim.tbl_values(active)) do
        cancel(e, "cancelled", "Editor exiting")
      end
      vim.wait(3500, function()
        return next(owners) == nil
      end, 30)
    end,
  })
  setup_done = true
  check_pi(model())
  return true
end

function M.configuration()
  return opts or defaults
end

return M
