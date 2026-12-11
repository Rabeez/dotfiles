local M = {}
local diagnostic = require("pi_workbench.diagnostic")

local function block(text, ft)
  local fence = "```"
  while text:find(fence, 1, true) do
    fence = fence .. "`"
  end
  return fence .. (ft or "") .. "\n" .. text .. "\n" .. fence
end

---@param req PiWorkbenchRequest
---@param entry PiWorkbenchEntry?
---@param native_input? string
---@param native_output? string
---@return string
function M.render(req, entry, native_input, native_output)
  local model = req.model and (req.model.provider .. "/" .. req.model.id) or "Pi"
  local lines = {
    "# " .. (req.diagnostic and "Fix diagnostic" or req.action:gsub("^%l", string.upper)),
    "",
    "**" .. req.status .. "** · " .. model .. " · " .. req.started,
  }
  if req.outcome then
    lines[#lines + 1] = req.outcome
  end
  if req.latency_ms then
    lines[#lines + 1] = ("**Latency:** %.1fs"):format(req.latency_ms / 1000)
  end
  local source = req.origin
  if source then
    local position = source.start and (":" .. (source.start[1] + 1)) or ""
    if source.start and source["end"] and source["end"][1] ~= source.start[1] then
      position = position .. "–" .. (source["end"][1] + 1)
    end
    lines[#lines + 1] = "**Source:** " .. source.path .. position
  end
  if req.diagnostic then
    vim.list_extend(
      lines,
      { "", "## Diagnostic", "", block(diagnostic.label(req.diagnostic) .. "\n" .. req.diagnostic.message) }
    )
  end
  if #req.attachments > 0 then
    vim.list_extend(lines, { "", "### Attachments" })
    for _, ref in ipairs(req.attachments) do
      lines[#lines + 1] = "- " .. ref.path .. " — " .. ref.kind
    end
  end
  local input = (entry and entry.draft) or req.draft or native_input
  vim.list_extend(lines, { "", "## Input", "", input and block(input) or "*Input was not retained.*" })
  local selection = (entry and entry.selection)
    or req.saved_selection
    or (req.saved_edit and table.concat(req.saved_edit.original, "\n"))
  if selection or (source and source.insertion) then
    vim.list_extend(lines, { "", "## Context", "" })
    if selection then
      vim.list_extend(lines, { block(selection, source and vim.filetype.match({ filename = source.path })) })
    elseif source then
      lines[#lines + 1] = ("Cursor at `%s:%d`"):format(source.path, (source.start and source.start[1] or 0) + 1)
    end
  end
  vim.list_extend(lines, { "", "## Output", "" })
  local output = (entry and entry.value) or req.saved_output or native_output
  if not output and req.saved_edit then
    output = req.saved_edit.replacement
  end
  local raw = (entry and entry.raw) or req.saved_result
  if not output and raw and req.action ~= "ask" then
    local ok, decoded = pcall(vim.json.decode, raw)
    if ok and type(decoded) == "table" then
      if decoded.version == "locations.v1" then
        output = decoded.items
      end
      if decoded.version == "edit.v1" then
        output = decoded.replacement
      end
    end
  end
  if type(output) == "table" then
    if #output == 0 then
      lines[#lines + 1] = "No matching locations."
    end
    for _, item in ipairs(output) do
      ---@cast item table
      local file, lnum = item.path or item.filename, item.line or item.lnum
      if type(file) == "string" and type(lnum) == "number" then
        file = vim.startswith(file, req.root .. "/") and file:sub(#req.root + 2) or file
        lines[#lines + 1] = ("- `%s:%d` — %s"):format(file, lnum, item.note or item.text or "")
      end
    end
  elseif type(output) == "string" then
    local ft = source and vim.filetype.match({ filename = source.path })
    lines[#lines + 1] = req.action == "edit" and (output == "" and "*Delete the selection.*" or block(output, ft))
      or output
  elseif raw then
    lines[#lines + 1] = req.action == "ask" and raw or block(raw)
  else
    lines[#lines + 1] = "*No output was retained for this request.*"
  end
  return table.concat(lines, "\n")
end

return M
