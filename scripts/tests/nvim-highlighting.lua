-- Run from the repo root:
-- nvim --headless -u NONE -i NONE -l scripts/tests/nvim-highlighting.lua
vim.opt.rtp:append(vim.fn.expand("~/.local/share/nvim/lazy/nvim-treesitter"))
vim.cmd("filetype on")
vim.cmd("syntax on")

-- Test our actual FileType callback without launching parser installations.
package.loaded["nvim-treesitter"] = { install = function() end }
local spec = dofile(".config/nvim/lua/plugins/treesitter.lua")
spec[1].config()

-- Reproduce an installed/orphaned parser with no highlighting queries.
local original_add = vim.treesitter.language.add
local original_query = vim.treesitter.query.get
vim.treesitter.language.add = function(language, ...)
  if language == "tmux" then
    return true
  end
  return original_add(language, ...)
end
vim.treesitter.query.get = function(language, ...)
  if language == "tmux" then
    return nil
  end
  return original_query(language, ...)
end
vim.cmd("edit .config/tmux/tmux.conf")
assert(vim.bo.filetype == "tmux", "tmux filetype was not detected")
assert(vim.bo.syntax == "tmux", "native tmux syntax was disabled")
assert(vim.b.current_syntax == "tmux", "native tmux syntax was not loaded")
assert(not vim.treesitter.highlighter.active[vim.api.nvim_get_current_buf()])
local group = vim.fn.synIDattr(vim.fn.synID(1, 1, 1), "name")
assert(group == "tmuxComment", "tmux comment lacks highlighting: " .. group)

-- An unavailable parser must fall back instead of raising a FileType error.
vim.cmd("enew")
vim.bo.filetype = "nonexistent_test_language"
assert(vim.bo.syntax == "nonexistent_test_language")
print("Highlighting regression tests passed")
