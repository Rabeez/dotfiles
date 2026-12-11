local M = {}
local uv = vim.uv
M.flags = {
  "--mode",
  "rpc",
  "--no-tools",
  "--no-extensions",
  "--no-mcp",
  "--no-skills",
  "--no-prompt-templates",
  "--no-context-files",
  "--no-themes",
  "--no-approve",
  "--offline",
  "--append-system-prompt",
  "Use the editor request contract.",
  "--system-prompt",
  "You answer requests from an editor. There are no tools. Use only the context provided in the conversation.",
}

---@param message any
---@return string?
function M.assistant_text(message)
  if type(message) ~= "table" or message.role ~= "assistant" then
    return
  end
  local parts = {}
  for _, block in ipairs(type(message.content) == "table" and message.content or {}) do
    if type(block) == "table" and block.type == "text" and type(block.text) == "string" then
      parts[#parts + 1] = block.text
    end
  end
  return table.concat(parts)
end

-- One turn per process; events have no request ID, so no other turn is ever queued.
-- on_exit always runs after the process is gone, before the result is delivered.
---@param spec PiWorkbenchRunSpec
---@param handlers PiWorkbenchRunHandlers
---@return fun(reason?: string)
function M.run(spec, handlers)
  local args = { spec.bin or "pi" }
  vim.list_extend(args, M.flags)
  if not spec.persistent then
    vim.list_extend(args, { "--no-session" })
  end
  if spec.thread then
    vim.list_extend(args, { "--session-dir", vim.fs.dirname(spec.thread.file), "--session", spec.thread.id })
  end
  local proc, failure, result, state, stop_timer
  local closing, exited, sent, ack, settled = false, false, false, false, false
  local calls, sequence, partial, stderr = {}, 0, "", ""
  local turn, first_text, last_text, submitted, compacted
  ---@type PiModel[]
  local models = {}
  local max_record = math.max(4 * spec.max_output_bytes, 2 * 1024 * 1024)

  local function close(reason, abort)
    if closing or exited then
      return
    end
    closing, failure = true, reason
    if abort and sent and not settled then
      pcall(proc.write, proc, vim.json.encode({ type = "abort", id = spec.id .. ":abort" }) .. "\n")
    end
    pcall(proc.write, proc, nil)
    stop_timer = vim.defer_fn(function()
      if not exited then
        pcall(proc.kill, proc, 9)
      end
    end, 3000)
  end
  local function call(kind, data, cb, soft)
    if closing then
      return
    end
    sequence = sequence + 1
    local id = spec.id .. ":" .. sequence
    calls[id] = { kind = kind, cb = cb, soft = soft }
    local record = vim.tbl_extend("force", data or {}, { id = id, type = kind })
    local ok = pcall(proc.write, proc, vim.json.encode(record) .. "\n")
    if not ok then
      close("Could not write to Pi RPC", true)
    end
  end

  local usage_epoch = 0
  local function publish_context(data)
    if handlers.context then
      handlers.context(data and data.contextUsage)
    end
  end
  local function sample_context(next_step)
    if not handlers.context then
      if next_step then
        next_step()
      end
      return
    end
    usage_epoch = usage_epoch + 1
    local epoch = usage_epoch
    call("get_session_stats", nil, function(data)
      if usage_epoch == epoch then
        publish_context(data)
      end
      if next_step then
        next_step()
      end
    end, true)
  end

  local function finish()
    if not ack or not settled or closing or result then
      return
    end
    local raw = M.assistant_text(turn)
    local err
    if settled.aborted then
      err = "Pi aborted the request"
    elseif not turn then
      err = "Pi returned no assistant message"
    elseif turn.stopReason ~= "stop" then
      err = ("Pi turn ended with %s"):format(tostring(turn.stopReason))
    end
    local ended = uv.hrtime()
    result = {
      raw = raw,
      error = err,
      state = state,
      compacted = compacted,
      usage = turn and turn.usage,
      assistant_timestamp = turn and turn.timestamp,
      latency_ms = (ended - submitted) / 1e6,
      ttft_ms = first_text and (first_text - submitted) / 1e6,
      stream_ms = first_text and last_text and (last_text - first_text) / 1e6,
    }
    if raw and #raw > spec.max_output_bytes then
      result.raw, result.error = nil, "Pi response exceeded output limit"
    end
    usage_epoch = usage_epoch + 1
    call("get_session_stats", nil, function(data)
      publish_context(data)
      result.stats = data
      close()
    end, true)
  end

  local function receive(row)
    if closing or row == "" then
      return
    end
    local ok, record = pcall(vim.json.decode, row)
    if not ok or type(record) ~= "table" or type(record.type) ~= "string" then
      close("Malformed Pi RPC record", true)
      return
    end
    local kind = record.type
    if kind == "response" then
      local pending = type(record.id) == "string" and calls[record.id]
      if not pending then
        return
      end
      calls[record.id] = nil
      if record.command ~= pending.kind then
        close("Mismatched Pi RPC response", true)
        return
      end
      if record.success ~= true and not pending.soft then
        close(tostring(record.error or ("Pi RPC rejected " .. pending.kind)), true)
        return
      end
      pending.cb(type(record.data) == "table" and record.data or nil)
    elseif kind == "extension_ui_request" or kind:match("^tool_execution_") then
      close("Unexpected Pi tool or extension event; request stopped", true)
    elseif sent then
      if
        kind == "message_update"
        and type(record.assistantMessageEvent) == "table"
        and record.assistantMessageEvent.type == "text_delta"
      then
        last_text = uv.hrtime()
        first_text = first_text or last_text
      elseif kind == "message_end" and type(record.message) == "table" and record.message.role == "assistant" then
        turn = record.message
      elseif kind == "turn_end" then
        sample_context()
      elseif kind == "compaction_end" and record.result and record.result ~= vim.NIL and not record.aborted then
        usage_epoch = usage_epoch + 1
        publish_context(nil)
        compacted = os.date("!%Y-%m-%dT%H:%M:%SZ")
      elseif kind == "agent_settled" then
        settled = record
        finish()
      end
    end
  end

  local ok, handle = pcall(vim.system, args, {
    cwd = spec.root,
    stdin = true,
    stdout = function(err, data)
      -- Queue only immutable chunks; all protocol state lives on the main loop.
      vim.schedule(function()
        if exited or closing then
          return
        end
        if err then
          close("Pi stdout error", true)
          return
        end
        if not data then
          return
        end
        partial = partial .. data
        local start = 1
        while not closing do
          local boundary = partial:find("\n", start, true)
          if not boundary then
            break
          end
          if boundary - start > max_record then
            close("Oversized Pi RPC record", true)
            break
          end
          receive(partial:sub(start, boundary - 1):gsub("\r$", ""))
          start = boundary + 1
        end
        partial = partial:sub(start)
        if #partial > max_record then
          close("Oversized Pi RPC record", true)
        end
      end)
    end,
    stderr = function(_, data)
      if data then
        stderr = (stderr .. data):sub(-4096)
      end
    end,
  }, function(out)
    vim.schedule(function()
      exited = true
      if stop_timer then
        stop_timer:stop()
        stop_timer:close()
      end
      handlers.on_exit()
      if failure then
        handlers.done({ error = failure, stderr = stderr, state = state })
        return
      end
      if not result or not closing or out.code ~= 0 then
        handlers.done({
          error = "Pi exited without a settled result (exit " .. out.code .. ")",
          stderr = stderr,
          state = state,
          raw = result and result.raw,
        })
        return
      end
      result.stderr = stderr
      handlers.done(result)
    end)
  end)
  if not ok then
    handlers.on_exit()
    handlers.done({ error = "Could not start Pi: " .. tostring(handle) })
    return function() end
  end
  proc = handle

  local function start()
    call("get_state", nil, function(data)
      state = data
      if not state or type(state.model) ~= "table" then
        close("Pi has no active model")
        return
      end
      if
        spec.discover
        and not vim.iter(models or {}):any(function(m)
          ---@cast m PiModel
          return m.provider == state.model.provider and m.id == state.model.id
        end)
      then
        close("Pi default model is unavailable; configure a model or use :PiModel")
        return
      end
      if state.isStreaming or state.isCompacting then
        close("Pi is not idle")
        return
      end
      if spec.persistent and (type(state.sessionId) ~= "string" or type(state.sessionFile) ~= "string") then
        close("Pi did not provide a persistent session")
        return
      end
      if
        spec.thread
        and (state.sessionId ~= spec.thread.id or uv.fs_realpath(state.sessionFile) ~= uv.fs_realpath(spec.thread.file))
      then
        close("Pi resumed a different session; no prompt sent")
        return
      end
      local proceed, err = handlers.on_state(state)
      if not proceed then
        close(err or "Could not record Pi state")
        return
      end
      if not spec.prompt then
        result = { state = state, models = models }
        close()
        return
      end
      sample_context(function()
        sent, submitted = true, uv.hrtime()
        call("prompt", { message = spec.prompt }, function(reply)
          if not reply or reply.disposition ~= "started" then
            close("Pi did not start the requested turn", true)
            return
          end
          ack = true
          handlers.phase("Generating")
          finish()
        end)
      end)
    end)
  end
  local function thinking()
    if spec.thinking then
      call("set_thinking_level", { level = spec.thinking }, start)
    else
      start()
    end
  end
  local function select_model()
    if spec.model then
      call("set_model", { provider = spec.model.provider, modelId = spec.model.id }, thinking)
    else
      thinking()
    end
  end
  if spec.discover then
    call("get_available_models", nil, function(data)
      models = {}
      for _, m in ipairs(data and type(data.models) == "table" and data.models or {}) do
        if type(m) == "table" and type(m.provider) == "string" and type(m.id) == "string" then
          models[#models + 1] = { provider = m.provider, id = m.id }
        end
      end
      if
        spec.model
        and not vim.iter(models):any(function(m)
          ---@cast m PiModel
          return m.provider == spec.model.provider and m.id == spec.model.id
        end)
      then
        close(
          ("Pi did not list %s/%s as available. Check the model ID and sign in through Pi."):format(
            spec.model.provider,
            spec.model.id
          )
        )
        return
      end
      if #models == 0 then
        close("Pi found no models with configured authentication. Sign in through Pi first.")
        return
      end
      if spec.discovery_only then
        result = { models = models }
        close()
        return
      end
      select_model()
    end)
  else
    select_model()
  end
  return function(reason)
    close(reason or "Cancelled", true)
  end
end

return M
