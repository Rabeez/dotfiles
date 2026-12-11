local api, uv = vim.api, vim.uv
local plugin = vim.fs.dirname(vim.fs.dirname(debug.getinfo(1, "S").source:sub(2)))
plugin = assert(uv.fs_realpath(plugin))
vim.opt.rtp:prepend(plugin)
local aw = require("pi_workbench")
local ctx = require("pi_workbench.context")
local pi = require("pi_workbench.pi")
local range = require("pi_workbench.range")
local store = require("pi_workbench.store")
local ui = require("pi_workbench.ui")
local base = vim.fn.tempname()
local a, b = base .. "/a", base .. "/b"
for _, dir in ipairs({ a .. "/.git", a .. "/node_modules", b .. "/.git" }) do
  vim.fn.mkdir(dir, "p")
end
local function write(path, lines)
  assert(vim.fn.writefile(lines, path) == 0)
end
write(a .. "/.hidden", { "one", "two" })
write(b .. "/other", { "secret" })
write(a .. "/node_modules/dep", { "dependency" })
assert(uv.fs_symlink(b .. "/other", a .. "/escape"))
assert(uv.fs_symlink(a, base .. "/alias"))
assert(ctx.root(base .. "/alias") == uv.fs_realpath(a))
a, b = assert(uv.fs_realpath(a)), assert(uv.fs_realpath(b))
local current = a

-- Use synthetic worktrees, models and diagnostics. Assert public behavior and
-- protocol/safety contracts, not the installed config or UI presentation.
local function eq(left, right)
  assert(vim.deep_equal(left, right), vim.inspect({ expected = left, got = right }))
end
local function scratch(lines)
  local buf = api.nvim_create_buf(false, true)
  api.nvim_set_current_buf(buf)
  api.nvim_buf_set_lines(buf, 0, -1, true, lines)
  return buf
end
local function lines(buf)
  return api.nvim_buf_get_lines(buf, 0, -1, true)
end
local function protocol()
  local out, exited, phase
  local samples = {}
  pi.run({ root = a, id = "smoke", bin = plugin .. "/tests/fake_pi.py", prompt = "fixture", max_output_bytes = 1000 }, {
    context = function(sample)
      samples[#samples + 1] = assert(sample).percent
    end,
    on_exit = function()
      exited = true
    end,
    on_state = function(state)
      eq("test", state.model.id)
      return true
    end,
    phase = function(s)
      phase = s
    end,
    done = function(result)
      assert(exited)
      out = result
    end,
  })
  assert(vim.wait(3000, function()
    return out
  end))
  assert(not out.error, tostring(out.error) .. "\n" .. tostring(out.stderr))
  eq("Generating", phase)
  eq("héllo\u{2028}again", out.raw)
  eq(25, out.stats.tokens.input)
  eq(60, samples[1])
  eq(76, samples[#samples])
  assert(out.ttft_ms and out.latency_ms >= out.ttft_ms)
end

local function offline_pi()
  if vim.env.PI_WORKBENCH_TEST_INSTALLED_PI ~= "1" then
    return
  end
  local function get(thread)
    local state, out
    pi.run({ root = a, id = "installed", max_output_bytes = 1000, persistent = thread ~= nil, thread = thread }, {
      on_exit = function() end,
      on_state = function(s)
        state = s
        return true
      end,
      phase = function()
        error("must not prompt")
      end,
      done = function(result)
        out = result
      end,
    })
    assert(vim.wait(8000, function()
      return out
    end))
    assert(state and not out.error, tostring(out.error) .. "\n" .. tostring(out.stderr))
    return state
  end
  assert(get().model.id)
  local native = { root = a, id = "e9b510c6-a291-48f1-811e-d40a4e078ce7" }
  native.file = a .. "/2026-12-01T00-00-00-000Z_" .. native.id .. ".jsonl"
  write(
    native.file,
    { vim.json.encode({ type = "session", version = 3, id = native.id, timestamp = "2026-12-01T00:00:00Z", cwd = a }) }
  )
  local state = get(native)
  eq(native.id, state.sessionId)
  eq(native.file, state.sessionFile)
end

local function ranges()
  local buf = scratch({ "above", "foo TARGET bar", "below" })
  local t = assert(range.capture(buf, { 1, 4 }, { 1, 10 }, false))
  api.nvim_buf_set_lines(buf, 0, 0, true, { "inserted" })
  assert(range.validate(t))
  api.nvim_buf_set_text(buf, 2, 14, 2, 14, { "!" })
  assert(range.apply(t, "new"))
  eq({ "inserted", "above", "foo new bar!", "below" }, lines(buf))
  vim.cmd.undo()
  eq({ "inserted", "above", "foo TARGET bar!", "below" }, lines(buf))
  range.clear(t)
  t = assert(range.capture(buf, { 2, 4 }, { 2, 10 }, false))
  api.nvim_buf_set_text(buf, 2, 5, 2, 6, { "x" })
  api.nvim_buf_set_text(buf, 2, 5, 2, 6, { "A" })
  assert(not range.validate(t), "touch-and-restore must invalidate")
  range.clear(t)
  local lb = scratch({ "line", "keep" })
  local line = assert(range.capture(lb, { 0, 0 }, { 0, 4 }, true))
  assert(range.apply(line, ""))
  eq({ "keep" }, lines(lb))
  vim.cmd.undo()
  eq({ "line", "keep" }, lines(lb))
  local mb = scratch({ "aéz" })
  api.nvim_win_set_cursor(0, { 1, 1 })
  vim.cmd.normal({ bang = true, args = { "v" } })
  local v = assert(range.visual(false))
  eq({ "é" }, v.original)
  vim.cmd.normal({ bang = true, args = { "\27" } })
  eq(mb, api.nvim_get_current_buf())
  local file = a .. "/reload"
  write(file, { "original" })
  vim.cmd.edit(file)
  local reloaded = api.nvim_get_current_buf()
  t = assert(range.capture(reloaded, { 0, 0 }, { 0, 8 }, false))
  vim.cmd("edit!")
  assert(not range.validate(t), "reload must invalidate even identical text")
  t = assert(range.capture(reloaded, { 0, 0 }, { 0, 8 }, false))
  api.nvim_buf_delete(reloaded, { force = true })
  assert(not range.validate(t), "wipe must invalidate")
end

local function usage_alerts()
  local usage = require("pi_workbench.usage")
  local warns = {}
  local pressure = usage.new(function(text, level)
    warns[#warns + 1] = { text, level }
  end)
  pressure.context(a, "thread", { percent = 59.9 })
  pressure.context(a, "thread", { percent = 60 })
  pressure.context(a, "thread", { percent = 71 })
  pressure.quota("fixture-account", {
    { label = "5h", usedPercent = 97, detail = "5h: 3% (↺1h 30m)" },
    { label = "7d", usedPercent = 4 },
  })
  local context, quota = pressure.segments(a, "fixture-account")
  eq(1, context.severity)
  eq(2, quota.severity)
  assert(context.text:find("71%", 1, true))
  assert(quota.text:find("97%", 1, true))
  eq(2, #warns)
  eq(vim.log.levels.WARN, warns[1][2])
  eq(vim.log.levels.ERROR, warns[2][2])
  assert(warns[2][1]:find("5h", 1, true), "alert identifies the exhausted quota window")
  pressure.context(a, "thread", { percent = 75 })
  pressure.context(a, "thread", nil) -- compaction: hide the stale value
  eq(0, pressure.segments(a, "fixture-account").severity)
  pressure.context(a, "thread", { percent = 76 }) -- unknown isn't recovery
  eq(3, #warns)
  pressure.context(a, "thread", { percent = 20 })
  pressure.context(a, "thread", { percent = 60 })
  eq(4, #warns)
  eq(nil, pressure.segments(b, "fixture-account"))
  pressure.quota("fixture-account", nil)
  local _, hidden = pressure.segments(a, "fixture-account")
  eq(nil, hidden)
  pressure.quota("fixture-account", { { label = "5h", usedPercent = 97 } })
  eq(4, #warns)
end

local function preflight()
  local availability = require("pi_workbench.availability")
  local config = vim.tbl_extend("force", aw.configuration(), { pi = plugin .. "/tests/fake_pi.py" })
  ---@type PiWorkbenchReply?
  local result
  availability.probe(config, { provider = "fake", id = "missing" }, function(reply)
    result = reply
  end)
  assert(vim.wait(3000, function()
    return result ~= nil
  end))
  assert(assert(assert(result).error):find("fake/missing", 1, true))
  result = nil
  availability.probe(config, { provider = "fake", id = "test" }, function(reply)
    result = reply
  end)
  assert(vim.wait(3000, function()
    return result ~= nil
  end))
  local valid = assert(result) --[[@as PiWorkbenchReply]]
  assert(not valid.error and valid.state and valid.state.model and valid.state.model.id == "test")

  assert(not aw.setup({ pi = base .. "/missing-pi" }))
  assert(aw.readiness().error:find("not executable", 1, true))
  assert(vim.fn.exists(":PiEdit") == 0)
  assert(not aw.setup({ model = "missing-provider" }))
  assert(vim.fn.exists(":PiStatus") == 0)
end

local function status_float()
  local origin = api.nvim_get_current_win()
  local report = {}
  for i = 1, 100 do
    report[i] = "status row " .. i
  end
  ui.status("Ready", "DiagnosticOk", report, function()
    return { "new contents" }, "WARN", "DiagnosticWarn"
  end, function() end, function() end)
  local win, buf = api.nvim_get_current_win(), api.nvim_get_current_buf()
  local cfg = api.nvim_win_get_config(win)
  assert(cfg.relative ~= "" and cfg.height < #report, "long status opens in a scrollable float")
  assert(cfg.footer and #cfg.footer > 0, "status keeps its controls in view")
  vim.cmd.normal({ bang = true, args = { "G" } })
  eq(report[#report], api.nvim_get_current_line())
  eq(cfg.footer, api.nvim_win_get_config(win).footer)
  assert(not vim.bo[buf].modifiable and vim.bo[buf].readonly)
  vim.fn.maparg("r", "n", false, true).callback()
  eq({ "new contents" }, lines(buf))
  assert(vim.inspect(api.nvim_win_get_config(win).title):find("WARN", 1, true), "refresh updates severity")
  vim.fn.maparg("q", "n", false, true).callback()
  eq(origin, api.nvim_get_current_win())
end

local function answer_float()
  local question, answer = "What changed?\nAnd why?", "**The answer.**"
  local context = "const sample = 1;\nreturn sample;"
  local buf, win = ui.answer(question, answer, true, context)
  local function rendered()
    return table.concat(lines(buf), "\n")
  end
  local question_at = assert(rendered():find(question, 1, true), "shows the full question")
  local answer_at = assert(rendered():find(answer, 1, true), "shows the full answer")
  assert(question_at < answer_at)
  assert(not rendered():find(context, 1, true), "context starts collapsed")
  local row
  for i, line in ipairs(lines(buf)) do
    if line:find("Context", 1, true) then
      row = i
      break
    end
  end
  api.nvim_win_set_cursor(win, { assert(row, "context toggle is visible"), 0 })
  local toggle = vim.fn.maparg("<CR>", "n", false, true).callback
  toggle()
  assert(rendered():find(context, 1, true), "expansion shows the full context")
  toggle()
  assert(not rendered():find(context, 1, true), "collapse hides the context again")
  api.nvim_win_close(win, true)
end

local function cursor_range()
  local buf = api.nvim_create_buf(true, false)
  api.nvim_set_current_buf(buf)
  api.nvim_buf_set_lines(buf, 0, -1, false, { "above", "keep", "below" })
  api.nvim_win_set_cursor(0, { 2, 0 })
  local point = assert(range.cursor(true))
  api.nvim_buf_set_lines(buf, 1, 1, true, { "new unrelated line" })
  api.nvim_buf_set_text(buf, 0, 0, 0, 1, { "A" })
  assert(range.apply(point, "class D:\n    pass\n"))
  eq({ "Above", "new unrelated line", "class D:", "    pass", "keep", "below" }, lines(buf))
  range.clear(point)
  api.nvim_win_set_cursor(0, { 5, 0 })
  point = assert(range.cursor(true))
  api.nvim_buf_set_text(buf, 4, 0, 4, 0, { "x" })
  api.nvim_buf_set_text(buf, 4, 0, 4, 1, { "" })
  assert(not range.apply(point, "unsafe"), "touching and restoring the anchor line must invalidate it")
  range.clear(point)
end

local function excerpt_and_review()
  local file = a .. "/.hidden"
  local buf = vim.fn.bufadd(file)
  vim.fn.bufload(buf)
  local ns = api.nvim_create_namespace("pi_workbench.test_diagnostics")
  vim.diagnostic.set(ns, buf, { { lnum = 0, col = 0, message = "fixture diagnostic" } })
  local snippet
  ctx.excerpt("diagnostic", a, buf, 0, 0, 1024, ctx.excluded_dirs, function(value)
    snippet = value
  end)
  assert(assert(snippet).text:find("fixture diagnostic", 1, true))
  vim.diagnostic.reset(ns, buf)
  local before, after = {}, {}
  for line = 1, 24 do
    before[line], after[line] = "line " .. line, "line " .. line
  end
  after[2], after[21] = "first", "second"
  local comment
  ui.review({
    req = {
      version = 1,
      id = "fixture",
      action = "edit",
      root = a,
      started = store.now(),
      status = "ready",
      attachments = {},
      context_bytes = 0,
      origin = { path = file, kind = "fixture", changedtick = 1 },
    },
    original = before,
    value = table.concat(after, "\n"),
  }, {
    revise = function(value)
      comment = value
    end,
  })
  local next_hunk = vim.fn.maparg("]a", "n", false, true).callback
  next_hunk()
  local first = api.nvim_win_get_cursor(0)[1]
  assert(api.nvim_get_current_line():match("^@@"))
  next_hunk()
  assert(api.nvim_win_get_cursor(0)[1] > first)
  vim.fn.maparg("[a", "n", false, true).callback()
  eq(first, api.nvim_win_get_cursor(0)[1])
  vim.cmd.normal({ bang = true, args = { "V" } })
  vim.fn.maparg("r", "x", false, true).callback()
  assert(comment and comment:match("^@@"))
end

local function workbench()
  local request, prepared, review, messages
  ---@diagnostic disable-next-line: duplicate-set-field
  ui.notify = function(msg)
    messages = msg
  end
  local real_prompt = ui.prompt
  ---@diagnostic disable-next-line: duplicate-set-field
  ui.prompt = function(_, spec)
    prepared = spec
  end
  ---@diagnostic disable-next-line: duplicate-set-field
  ui.review = function(entry, handlers)
    review = { entry, handlers }
  end
  ---@diagnostic disable-next-line: duplicate-set-field
  ui.result = function(_, text)
    messages = text
  end
  local availability = require("pi_workbench.availability")
  ---@diagnostic disable-next-line: duplicate-set-field
  availability.probe = function(_, model, callback)
    callback({ state = { model = model or { provider = "fake", id = "test" } } })
  end
  ---@diagnostic disable-next-line: duplicate-set-field
  pi.run = function(spec, handlers)
    request = { spec = spec, handlers = handlers }
    local ss = { model = { provider = "fake", id = "test" } }
    if spec.persistent then
      ss.sessionId = "4444-6666"
      ss.sessionFile = a .. "/thread.jsonl"
      write(ss.sessionFile, { vim.json.encode({ type = "session", id = ss.sessionId, cwd = a }) })
    end
    assert(handlers.on_state(ss))
    handlers.phase("Generating")
    return function(reason)
      messages = reason
    end
  end
  aw.setup({
    state_dir = base .. "/state",
    pi = plugin .. "/tests/fake_pi.py",
    rex = plugin .. "/tests/fake_rex.py",
    project_root = function()
      return current
    end,
    timeout_ms = 200,
    save_selection = true,
  })
  vim.g.pi_workbench_disable_auto_float = true
  local function start(paths)
    local data, err = prepared.prepare("instruction", paths or {})
    assert(data, err)
    prepared.submit(data)
    return request
  end
  local function done(raw, r)
    r = r or request
    r.handlers.on_exit()
    r.handlers.done({ raw = raw })
  end
  local function edit(buf)
    api.nvim_set_current_buf(buf)
    api.nvim_win_set_cursor(0, { 1, 0 })
    vim.cmd.normal({ bang = true, args = { "ve" } })
    aw.edit()
    return start()
  end
  local function replacement(text)
    return vim.json.encode({ version = "edit.v1", replacement = text })
  end
  local target = scratch({ "abc", "keep" })
  edit(target)
  api.nvim_buf_set_text(target, 0, 1, 0, 2, { "x" })
  done(replacement("replacement"))
  aw.view()
  assert(review and not review[2].apply, "stale response has no apply")
  review[2].reject()
  eq({ "axc", "keep" }, lines(target))

  edit(target)
  done(replacement("fresh"))
  aw.view()
  assert(review[2].apply)
  api.nvim_buf_set_text(target, 0, 0, 0, 3, { "later" })
  assert(not review[2].apply(), "reverify between review and apply")
  eq({ "later", "keep" }, lines(target))
  aw.cancel()

  local old = edit(target)
  aw.cancel()
  edit(target)
  done(replacement("late"), old)
  done(replacement("new"))
  aw.view()
  eq("new", review[1].value)
  assert(review[2].apply())
  eq({ "new", "keep" }, lines(target))

  edit(target)
  done("{malformed")
  aw.view()
  eq("{malformed", messages)
  eq({ "new", "keep" }, lines(target))

  local timed = edit(target)
  assert(vim.wait(600, function()
    return messages:find("timed out", 1, true) ~= nil
  end))
  done(replacement("too late"), timed)
  eq({ "new", "keep" }, lines(target))

  assert(not ctx.resolve(a, "../b/other"))
  assert(not ctx.resolve(a, "escape"))
  assert(not ctx.resolve(a, "/etc/passwd"))
  assert(not ctx.resolve(a, "node_modules/dep"))
  assert(not ctx.attachment(a, ".hidden", 2))
  eq("disk snapshot", assert(ctx.attachment(a, ".hidden", 512)).kind)
  local hid = vim.fn.bufadd(a .. "/.hidden")
  vim.fn.bufload(hid)
  api.nvim_buf_set_lines(hid, 0, 1, true, { "unsaved" })
  eq("unsaved buffer snapshot", assert(ctx.attachment(a, ".hidden", 512)).kind)

  vim.fn.setqflist({}, " ", { title = "unrelated", items = { { filename = a .. "/.hidden", lnum = 1 } } })
  local id = vim.fn.getqflist({ id = 0 }).id
  local function locate(path, line, changed)
    aw.locate()
    start({ ".hidden" })
    if changed then
      api.nvim_buf_set_lines(hid, 0, 1, true, { "changed" })
    end
    done(vim.json.encode({ version = "locations.v1", items = { { path = path, line = line, note = "match" } } }))
  end
  locate("escape", 1)
  eq(id, vim.fn.getqflist({ id = 0 }).id)
  locate(".hidden", 20)
  eq(id, vim.fn.getqflist({ id = 0 }).id)
  locate(".hidden", 1, true)
  eq(id, vim.fn.getqflist({ id = 0 }).id)
  locate(".hidden", 2)
  local qf = vim.fn.getqflist({ id = 0, items = 0 })
  assert(qf.id ~= id)
  eq(2, qf.items[1].lnum)

  local function project()
    aw.ask("project")
    return start()
  end
  scratch({ "context sample" })
  vim.cmd("1PiAsk")
  local selected = start({ ".hidden" })
  local sent = vim.json.decode(assert(selected.spec.prompt:match("\n\n([^\n]+)")))
  eq("context sample", sent.selection)
  eq(".hidden", sent.attachments[1].path)
  eq(nil, sent.attachments[1].text)
  eq(a .. "/.hidden", sent.attachments[1].name)
  local contents = assert(ctx.attachment(a, ".hidden", 1024)).text
  assert(selected.spec.prompt:find(('<file name="%s/.hidden">\n%s\n</file>\n'):format(a, contents), 1, true))
  done("selection answer", selected)
  local saved = store.history(store.dir(base .. "/state", a), a)[1]
  eq("context sample", saved.saved_selection)
  aw.view()
  local answer_win = api.nvim_get_current_win()
  -- The answer actions use the actual disposable answer buffer.
  vim.fn.maparg("i", "n", false, true).callback()
  assert(messages:find("context sample", 1, true) and messages:find("<file", 1, true))
  local original_select = vim.ui.select
  ---@diagnostic disable-next-line: duplicate-set-field
  vim.ui.select = function(choices, _, callback)
    callback(choices[1])
  end
  vim.fn.maparg("f", "n", false, true).callback()
  vim.ui.select = original_select
  local follow = start()
  local carried = vim.json.decode(assert(follow.spec.prompt:match("\n\n([^\n]+)")))
  eq("selection answer", carried.follow_up_context.answer)
  eq("context sample", carried.follow_up_context.selection)
  assert(not follow.spec.persistent and #carried.attachments == 0)
  done("follow-up answer", follow)
  api.nvim_win_close(answer_win, true)
  assert(require("pi_workbench.history").render(saved):find("## Context", 1, true))
  local insert_buf = api.nvim_create_buf(true, false)
  api.nvim_set_current_buf(insert_buf)
  api.nvim_buf_set_lines(insert_buf, 0, -1, false, { "existing" })
  vim.cmd.PiEdit()
  local inserting = start()
  local packet = vim.json.decode(assert(inserting.spec.prompt:match("\n\n([^\n]+)")))
  assert(packet.origin.insertion and packet.selection == nil)
  assert(inserting.spec.prompt:find("zero-width insertion", 1, true))
  done(replacement("new\n"), inserting)
  aw.view()
  review[2].revise("+new")
  local revised = start()
  local revision = vim.json.decode(assert(revised.spec.prompt:match("\n\n([^\n]+)")))
  eq("+new", revision.revision_excerpt)
  eq("new\n", revision.previous_proposal)
  done(replacement("new\n"), revised)
  aw.view()
  assert(review[2].apply())
  eq({ "new", "existing" }, lines(insert_buf))
  local fix_buf = api.nvim_create_buf(true, false)
  api.nvim_set_current_buf(fix_buf)
  api.nvim_buf_set_name(fix_buf, a .. "/fix.lua")
  vim.bo[fix_buf].filetype = "lua"
  local broken = { "local context = 1", "local result = bad", "  + context", "return result" }
  api.nvim_buf_set_lines(fix_buf, 0, -1, false, broken)
  local ns = api.nvim_create_namespace("pi_workbench.test_fix")
  local message = "Undefined variable `bad`\nUse a declared value"
  local problem = {
    lnum = 1,
    col = 15,
    end_lnum = 3,
    end_col = 0,
    severity = vim.diagnostic.severity.ERROR,
    message = message,
    source = "LuaLS",
    code = "undefined-global",
  }
  vim.diagnostic.set(ns, fix_buf, { problem })
  api.nvim_win_set_cursor(0, { 1, 0 })
  local old_prompt = prepared
  vim.cmd.PiFix()
  eq(old_prompt, prepared)
  assert(messages:find("No diagnostic under the cursor", 1, true))
  api.nvim_win_set_cursor(0, { 4, 0 }) -- Exclusive range end does not match.
  vim.cmd.PiFix()
  eq(old_prompt, prepared)
  api.nvim_win_set_cursor(0, { 1, 0 })
  vim.cmd.normal({ args = { "]d" } })
  vim.diagnostic.set(ns, fix_buf, { problem, { lnum = 1, col = 15, message = "Another diagnostic" } })
  local select = vim.ui.select
  ---@diagnostic disable-next-line: duplicate-set-field
  vim.ui.select = function(choices, opts, callback)
    eq(2, #choices)
    for _, choice in ipairs(choices) do
      if choice.message == message then
        assert(opts.format_item(choice):find("Undefined variable", 1, true), "picker identifies the problem")
        callback(choice)
        return
      end
    end
    error("Diagnostic missing from picker")
  end
  vim.cmd.PiFix()
  vim.ui.select = select
  prepared.cancel() -- Closing a fix prompt must release the tracked edit slot.
  vim.diagnostic.set(ns, fix_buf, { problem })
  vim.cmd.PiFix()
  local fixing = start()
  local fix_packet = vim.json.decode(assert(fixing.spec.prompt:match("\n\n([^\n]+)")))
  eq("instruction", fix_packet.instruction)
  eq(message, fix_packet.diagnostic.message)
  eq("LuaLS", fix_packet.diagnostic.source)
  eq("undefined-global", fix_packet.diagnostic.code)
  eq({ 1, 15 }, fix_packet.diagnostic.start)
  eq({ 3, 0 }, fix_packet.diagnostic["end"])
  eq("fix.lua", fix_packet.origin.path)
  eq("lua", fix_packet.surrounding_code.filetype)
  eq("local result = bad\n  + context", fix_packet.selection)
  eq({ "local context = 1" }, fix_packet.surrounding_code.before.lines)
  eq({ "return result" }, fix_packet.surrounding_code.after.lines)
  assert(not fixing.spec.persistent)
  done(replacement("local result = context"), fixing)
  eq(broken, lines(fix_buf))
  aw.view()
  review[2].revise("keep the surrounding code")
  local fix_revision = start()
  local revised_packet = vim.json.decode(assert(fix_revision.spec.prompt:match("\n\n([^\n]+)")))
  eq(fix_packet.diagnostic, revised_packet.diagnostic)
  done(replacement("local result = context + 1"), fix_revision)
  aw.view()
  assert(review[2].apply())
  eq({ broken[1], "local result = context + 1", broken[4] }, lines(fix_buf))
  assert(not uv.fs_stat(a .. "/fix.lua"), "review must not save the buffer")
  local fix_record = store.history(store.dir(base .. "/state", a), a)[1]
  eq(message, fix_record.diagnostic.message)
  eq("applied", fix_record.status)
  assert(not rawget(fix_record, "surrounding_code"))
  assert(require("pi_workbench.history").render(fix_record):find(message, 1, true))

  api.nvim_buf_set_lines(fix_buf, 0, -1, false, { "é", "keep" })
  vim.diagnostic.set(ns, fix_buf, { { lnum = 0, col = 2, message = "Missing punctuation at EOL" } })
  api.nvim_win_set_cursor(0, { 1, 0 })
  vim.cmd.PiFix()
  local eol_fix = start()
  api.nvim_buf_set_lines(fix_buf, 0, 1, true, { "changed" })
  done(replacement("é;"), eol_fix)
  aw.view()
  assert(not review[2].apply, "diagnostic fixes must still use stale-target guards")
  review[2].reject()
  eq({ "changed", "keep" }, lines(fix_buf))

  local first = project()
  local component = aw.lualine_integration()
  local starting = component[1]()
  assert(
    vim.wait(180, function()
      return component[1]() ~= starting
    end, 10),
    "the status indicator updates during generation"
  )
  assert(not first.spec.thread)
  aw.ask("project")
  assert(not prepared.prepare("second", {}), "same worktree must serialize persistent turns")
  done("answer", first)
  local finished = component[1]()
  vim.wait(180, function()
    return component[1]() ~= finished
  end, 10)
  eq(finished, component[1]())
  local resumed = project()
  eq("4444-6666", resumed.spec.thread.id)
  local native = resumed.spec.thread
  vim.fn.writefile({
    vim.json.encode({ type = "message", message = { role = "user", content = resumed.spec.prompt } }),
    vim.json.encode({
      type = "message",
      message = {
        role = "assistant",
        stopReason = "stop",
        content = {
          { type = "text", text = "follow-up" },
        },
      },
    }),
  }, native.file, "a")
  done("follow-up", resumed)
  local history = store.history(store.dir(base .. "/state", a), a)
  local answer, input = store.native_answer(native, history[1])
  eq("follow-up", answer)
  eq("instruction", input)
  local transcript = vim.fn.readfile(native.file)
  for i, line in ipairs(transcript) do
    transcript[i] = line:gsub("Pi Workbench · request ", "Agent Workbench · request ")
  end
  write(native.file, transcript)
  local legacy_answer, legacy_input = store.native_answer(native, history[1])
  eq(answer, legacy_answer)
  eq(input, legacy_input)
  local history_view = require("pi_workbench.history")
  local rendered = history_view.render(history[1], nil, input, answer)
  assert(rendered:find("## Input", 1, true) and rendered:find("instruction", 1, true))
  assert(rendered:find("## Output", 1, true) and rendered:find("follow-up", 1, true))
  assert(not rendered:find("thread_id", 1, true))
  local location_record = vim.tbl_extend("force", history[1], {
    action = "locate",
    saved_result = vim.json.encode({
      version = "locations.v1",
      items = { { path = ".hidden", line = 2, note = "source match" } },
    }),
  })
  rendered = history_view.render(location_record)
  assert(rendered:find(".hidden:2", 1, true) and rendered:find("source match", 1, true))
  assert(not rendered:find("locations.v1", 1, true), "history renders locations instead of raw protocol JSON")
  vim.cmd.PiModel("fake/override")
  local overridden = project()
  eq({ provider = "fake", id = "override" }, overridden.spec.model)
  done("override reply", overridden)
  vim.cmd.PiModel("reset")
  local reset = project()
  eq(nil, reset.spec.model)
  done("default reply", reset)
  current = b
  eq({}, store.history(store.dir(base .. "/state", b), b))
  aw.view()
  assert(messages:find("No recent result", 1, true))
  current = a
  local rows = store.history(store.dir(base .. "/state", a), a)
  local recorded
  for _, row in ipairs(rows) do
    if row.id == selected.spec.id then
      recorded = row
    end
    assert(not row.saved_output and not row.saved_result and not row.saved_edit, "results are not saved by default")
  end
  eq("context sample", assert(recorded, "history retains completed requests").saved_selection)

  -- Exercise real prompt submission and cancellation, including focus restoration.
  ui.prompt = real_prompt
  local origin = api.nvim_get_current_win()
  vim.cmd.PiAsk("project")
  assert(api.nvim_win_get_config(0).relative ~= "")
  local f = api.nvim_get_current_buf()
  api.nvim_buf_set_lines(f, 0, -1, false, { "from real prompt" })
  vim.cmd.stopinsert()
  local submit = vim.fn.maparg("<CR>", "n", false, true)
  assert(submit and submit.callback)
  submit.callback()
  eq(origin, api.nvim_get_current_win())
  assert(request.spec.prompt:find("from real prompt", 1, true), "submits what was typed")
  done("ok")
  local submitted = request
  vim.cmd.PiAsk("project")
  vim.cmd.stopinsert()
  vim.fn.maparg("q", "n", false, true).callback()
  eq(origin, api.nvim_get_current_win())
  eq(submitted, request)

  -- Promote a busy persistent thread; the fake owner exits after the stop and
  -- only then may the fake Rex consume the exact ID. No real tab is opened.
  ui.prompt = function(_, spec)
    prepared = spec
  end
  local busy = project()
  local old_select = vim.ui.select
  ---@diagnostic disable-next-line: duplicate-set-field
  vim.ui.select = function(options, _, choice)
    choice(options[1])
  end
  local handoff = base .. "/handoff"
  vim.env.REX_BLOCK = "fixture-block"
  vim.env.PI_WORKBENCH_TEST_HANDOFF = handoff
  vim.env.PI_WORKBENCH_TEST_WORKTREE = a
  vim.env.PI_WORKBENCH_TEST_BIN = vim.fn.exepath(busy.spec.bin)
  vim.env.PI_WORKBENCH_TEST_SESSION_DIR = vim.fs.dirname(native.file)
  vim.env.PI_WORKBENCH_TEST_SESSION_ID = native.id
  aw.promote()
  assert(
    vim.wait(500, function()
      return messages == "Request cancelled"
    end),
    "handoff asks the active editor turn to stop"
  )
  assert(not vim.wait(180, function()
    return uv.fs_stat(handoff) ~= nil
  end), "Rex cannot resume while Pi RPC still owns the session")
  done("late", busy)
  local handed_off = vim.wait(3000, function()
    return uv.fs_stat(handoff) ~= nil
  end)
  assert(handed_off, messages)
  eq({ native.id }, vim.fn.readfile(handoff))
  aw.ask("project")
  assert(not prepared.prepare("editor cannot resume promoted thread", {}))
  vim.ui.select = old_select
end

local ok, err = xpcall(function()
  protocol()
  offline_pi()
  preflight()
  usage_alerts()
  status_float()
  answer_float()
  cursor_range()
  excerpt_and_review()
  ranges()
  workbench()
end, debug.traceback)
vim.fn.delete(base, "rf")
if not ok then
  io.stderr:write(err .. "\n")
  vim.cmd.cquit(1)
end
print("Pi Workbench offline tests passed")
