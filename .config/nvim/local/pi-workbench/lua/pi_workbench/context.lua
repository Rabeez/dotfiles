local M = {}
local uv = vim.uv
M.excluded_dirs = {
  ".git",
  ".pixi",
  ".venv",
  "venv",
  "node_modules",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".tox",
  ".nox",
}

---@param dir? string
---@return string?
function M.root(dir)
  dir = uv.fs_realpath(dir or vim.fn.getcwd())
  if not dir then
    return nil
  end
  return uv.fs_realpath(vim.fs.root(dir, ".git") or dir)
end

---@param root string
---@param excluded? string[]
function M.options(root, excluded)
  -- Do not fall back to `find`, which cannot honor gitignore.
  local cmd = (vim.fn.executable("fd") == 1 or vim.fn.executable("fdfind") == 1) and "fd" or "rg"
  return { cwd = root, hidden = true, ignored = false, exclude = excluded or M.excluded_dirs, cmd = cmd }
end

local function relative(root, path)
  local prefix = root:gsub("/+$", "") .. "/"
  return path:sub(1, #prefix) == prefix and path:sub(#prefix + 1) or nil
end

---@param root string
---@param path string
---@param excluded? string[]
---@return string?, uv.fs_stat.result?
function M.resolve(root, path, excluded)
  if type(path) ~= "string" or path == "" or path:find("[%c\\]") or path:match("^[/~]") or path:find(":", 1, true) then
    return
  end
  local function allowed(rel)
    for part in (rel .. "/"):gmatch("([^/]*)/") do
      if part == "" or part == ".." or part == "." or vim.tbl_contains(excluded or M.excluded_dirs, part) then
        return false
      end
    end
    return true
  end
  if not allowed(path) then
    return
  end
  local real = uv.fs_realpath(root .. "/" .. path)
  local rel = real and relative(root, real)
  local stat = real and rel and allowed(rel) and uv.fs_stat(real)
  if stat and stat.type == "file" then
    return real, stat
  end
end

---@param path string
---@param limit integer
---@param expected? uv.fs_stat.result
---@return string?
function M.read(path, limit, expected)
  local fd = uv.fs_open(path, "r", 0)
  if not fd then
    return
  end
  local stat = uv.fs_fstat(fd)
  local data
  if
    stat
    and stat.type == "file"
    and stat.size <= limit
    and (not expected or (stat.ino == expected.ino and stat.dev == expected.dev))
  then
    data = uv.fs_read(fd, limit + 1, 0)
  end
  uv.fs_close(fd)
  if data and #data <= limit and not data:find("\0", 1, true) then
    return data
  end
end

---@param root string
---@param path string
---@param limit integer
---@param excluded? string[]
---@return PiWorkbenchAttachment?, string?
function M.attachment(root, path, limit, excluded)
  local real, stat = M.resolve(root, path, excluded)
  if not real then
    return nil, "Not a bounded project file: " .. tostring(path)
  end
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if
      vim.api.nvim_buf_is_loaded(buf)
      and vim.bo[buf].modified
      and uv.fs_realpath(vim.api.nvim_buf_get_name(buf)) == real
    then
      local text = table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), "\n")
      if vim.bo[buf].endofline then
        text = text .. "\n"
      end
      if #text > limit or text:find("\0", 1, true) then
        return nil, "Buffer snapshot too large or binary: " .. path
      end
      return {
        path = path,
        kind = "unsaved buffer snapshot",
        text = text,
        bytes = #text,
        changedtick = vim.api.nvim_buf_get_changedtick(buf),
      }
    end
  end
  local text = M.read(real, limit, stat)
  if not text then
    return nil, "File unreadable, binary, or too large: " .. path
  end
  return { path = path, kind = "disk snapshot", text = text, bytes = #text }
end

function M.relative(root, path)
  return relative(root, path)
end

M.diagnostics_ref = "@diagnostics"

---@param root string
---@param excluded string[]
---@return string[]
function M.open_buffers(root, excluded)
  local paths, seen = {}, {}
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buf) and vim.bo[buf].buftype == "" then
      local path = relative(root, vim.api.nvim_buf_get_name(buf))
      if path and not seen[path] and M.resolve(root, path, excluded) then
        paths[#paths + 1], seen[path] = path, true
      end
    end
  end
  table.sort(paths)
  return paths
end

---@param root string
---@param limit integer
---@param excluded string[]
---@return PiWorkbenchAttachment?, string?
function M.diagnostics(root, limit, excluded)
  local list = {}
  for _, d in ipairs(vim.diagnostic.get()) do
    local path = relative(root, vim.api.nvim_buf_get_name(d.bufnr))
    if path and M.resolve(root, path, excluded) then
      if #list >= 100 or #d.message > limit then
        return nil, "Project diagnostics exceed the attachment limit"
      end
      list[#list + 1] = { file = path, line = d.lnum + 1, severity = d.severity, message = d.message }
    end
  end
  local data = vim.json.encode(list)
  if #data > limit then
    return nil, "Project diagnostics exceed the attachment limit"
  end
  return { path = M.diagnostics_ref, kind = "diagnostic snapshot", text = data, bytes = #data }
end

---Capture data only; never run model-provided commands.
---@param kind string
---@param root string
---@param buf integer
---@param row integer
---@param col integer
---@param limit integer
---@param excluded string[]
---@param done fun(file: PiWorkbenchAttachment?, error?: string)
function M.excerpt(kind, root, buf, row, col, limit, excluded, done)
  if not vim.api.nvim_buf_is_loaded(buf) then
    done(nil, "Original buffer is no longer loaded")
    return
  end
  local path = relative(root, vim.api.nvim_buf_get_name(buf))
  if not path or not M.resolve(root, path, excluded) then
    done(nil, "Original buffer is outside project scope")
    return
  end
  local function snapshot(label, first, last, text)
    if #text > limit or text:find("\0", 1, true) then
      done(nil, "Excerpt exceeds the text attachment limit")
      return
    end
    done({ path = ("%s:%d–%d (%s)"):format(path, first, last, label), kind = label, text = text, bytes = #text })
  end
  if kind == "diagnostic" then
    local data = {}
    for _, d in ipairs(vim.diagnostic.get(buf, { lnum = row })) do
      data[#data + 1] =
        { line = d.lnum + 1, column = d.col + 1, message = d.message, severity = d.severity, source = d.source }
    end
    if #data == 0 then
      done(nil, "No diagnostic at the original cursor")
      return
    end
    snapshot("line diagnostics", row + 1, row + 1, vim.json.encode(data))
  elseif kind == "symbol" then
    local ok, node = pcall(vim.treesitter.get_node, { bufnr = buf, pos = { row, col }, ignore_injections = false })
    if not ok then
      node = nil
    end
    while node do
      local t = node:type()
      if
        t:match("function")
        or t:match("method_declaration")
        or t:match("class_definition")
        or t:match("class_declaration")
      then
        local first, _, last = node:range()
        snapshot("symbol snapshot", first + 1, last + 1, vim.treesitter.get_node_text(node, buf))
        return
      end
      node = node:parent()
    end
    done(nil, "No supported Tree-sitter symbol at the original cursor")
  elseif kind == "hunk" then
    if vim.bo[buf].modified then
      done(nil, "Git hunk uses disk; save first or attach a buffer excerpt")
      return
    end
    if vim.fn.executable("git") == 0 then
      done(nil, "Git is not installed")
      return
    end
    -- Literal project-relative path, no external diff drivers or textconv.
    local tick = vim.api.nvim_buf_get_changedtick(buf)
    vim.system(
      { "git", "--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "HEAD", "--", path },
      { cwd = root, text = true, timeout = 3000 },
      vim.schedule_wrap(function(result)
        if not vim.api.nvim_buf_is_loaded(buf) or tick ~= vim.api.nvim_buf_get_changedtick(buf) then
          done(nil, "Buffer changed during Git lookup")
          return
        end
        if result.code ~= 0 then
          done(nil, "Could not read Git changes against HEAD")
          return
        end
        local hunk, applies, start, finish = {}, false, 0, 0
        for _, line in ipairs(vim.split(result.stdout or "", "\n", { plain = true })) do
          local first, count = line:match("^@@ .* %+(%d+),?(%d*) @@")
          if first then
            if applies then
              snapshot("Git hunk vs HEAD", start, finish, table.concat(hunk, "\n"))
              return
            end
            start = tonumber(first) or 0
            finish = start + math.max(1, tonumber(count) or 1) - 1
            applies, hunk = row + 1 >= start and row + 1 <= finish, {}
          end
          if applies then
            hunk[#hunk + 1] = line
          end
        end
        if applies then
          snapshot("Git hunk vs HEAD", start, finish, table.concat(hunk, "\n"))
        else
          done(nil, "No Git hunk at the original cursor")
        end
      end)
    )
  end
end

return M
