local M = {}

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
local excluded = {}
for _, dir in ipairs(M.excluded_dirs) do
  excluded[dir] = true
end

-- Match directory components, not similarly named source files.
function M.is_dependency(path)
  for dir in path:gmatch("([^/]+)/") do
    if excluded[dir] then
      return true
    end
  end
  return false
end

-- Anchor to the project cwd, never the current buffer: it may be stdlib.
function M.root()
  local cwd = vim.uv.fs_realpath(vim.fn.getcwd()) or vim.fn.getcwd()
  local root = vim.fs.root(cwd, { ".git" }) or cwd
  return vim.uv.fs_realpath(root) or root
end

function M.file_picker_options(root)
  -- Snacks' `find` fallback does not respect ignore files.
  local cmd = (vim.fn.executable("fd") == 1 or vim.fn.executable("fdfind") == 1) and "fd" or "rg"
  return { cwd = root or M.root(), hidden = true, ignored = false, exclude = M.excluded_dirs, cmd = cmd }
end

function M.contains(path, root)
  if type(path) ~= "string" or path == "" or path:match("^%a[%w+.-]*://") or M.is_dependency(path) then
    return false
  end
  path = vim.fs.normalize(vim.fn.fnamemodify(path, ":p"))
  -- Resolve symlinks: /var and /private/var are the same on macOS, while
  -- a library symlink inside the project may actually point outside it.
  path = vim.uv.fs_realpath(path) or path
  if M.is_dependency(path) then
    return false
  end
  root = vim.uv.fs_realpath(root) or root
  root = vim.fs.normalize(root):gsub("/+$", "")
  return path:sub(1, #root + 1) == root .. "/"
end

return M
