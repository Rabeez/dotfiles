local M = {}

---@param target string
local function open_external(target)
  local process, err = vim.ui.open(target)
  if not process then
    error(err or "No system opener available", 0)
  end
  local result = process:wait(1000)
  if result.code ~= 0 then
    local detail = vim.trim(result.stderr or "")
    if detail == "" then
      detail = vim.trim(result.stdout or "")
    end
    local reason = result.code == 124 and "timed out" or ("exited with code %d"):format(result.code)
    error(("Could not open %s: %s%s"):format(target, reason, detail == "" and "" or "\n" .. detail), 0)
  end
end

---@param target string
local function open(target)
  if target == "" then
    error("No path or URL selected", 0)
  end
  local scheme = target:match("^([%a][%w+.-]*):")
  if scheme == "file" then
    target = vim.uri.to_fname(target)
  elseif scheme then
    return open_external(target)
  end

  local path = vim.fs.normalize(target)
  if not vim.startswith(path, "/") then
    -- Markdown assets are relative to the document; shell snippets often use the project cwd.
    local bufname = vim.api.nvim_buf_get_name(0)
    local parent = vim.bo.buftype == "" and bufname ~= "" and vim.fs.dirname(bufname) or nil
    local sibling = parent and vim.fs.normalize(vim.fs.joinpath(parent, path))
    path = sibling and vim.uv.fs_stat(sibling) and sibling or vim.fs.joinpath(vim.fn.getcwd(), path)
  end
  local stat, err = vim.uv.fs_stat(path)
  if not stat then
    error(err or ("Path not found: " .. path), 0)
  end
  if stat.type ~= "file" and stat.type ~= "directory" then
    error("Not a regular file or directory: " .. path, 0)
  end
  vim.cmd.edit({ args = { path }, magic = { file = false, bar = false } })
end

---@param target string
local function report(target)
  local ok, err = pcall(open, target)
  if not ok then
    vim.notify(tostring(err), vim.log.levels.ERROR, { title = "gx" })
  end
end

function M.normal()
  -- Keep stock gx's LSP, hyperlink, and Tree-sitter target detection where available.
  local get_urls = vim.ui._get_urls
  local targets = get_urls and get_urls() or {}
  report(targets[1] or vim.fn.expand("<cfile>"))
end

function M.visual()
  local lines = vim.fn.getregion(vim.fn.getpos("."), vim.fn.getpos("v"), {
    type = vim.fn.mode(),
    exclusive = vim.o.selection == "exclusive",
  })
  vim.cmd("normal! \27")
  report(table.concat(vim.tbl_map(vim.trim, lines)))
end

return M
