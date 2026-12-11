-- From the repo root: nvim --headless -u NONE -i NONE -l scripts/tests/nvim-open-target.lua
---@diagnostic disable-next-line: undefined-global
local vim = vim
local repo = vim.fn.getcwd()
vim.opt.rtp:prepend(repo .. "/.config/nvim")
require("config.keymaps")
vim.o.hidden = true

local root = vim.fn.tempname()
vim.fn.mkdir(root .. "/docs", "p")
root = assert(vim.uv.fs_realpath(root))
local source = root .. "/docs/guide.md"
local script = root .. "/setup.sh"
local asset = root .. "/docs/setup.png"
local spaced = root .. "/docs/setup notes %.txt"
for _, path in ipairs({ source, script, asset, spaced, root .. "/setup.png" }) do
	vim.fn.writefile({ "fixture" }, path)
end

local notice
vim.notify = function(msg)
	notice = msg
end
vim.ui.open = function(url)
	assert(url == "https://example.invalid", "unexpected external opener call: " .. url)
	return vim.system({ "sh", "-c", "echo 'specific opener error' >&2; exit 1" }, { text = true }), nil
end

---@param line string
---@param keys string
---@param expected string
local function check(line, keys, expected)
	vim.cmd.edit(source)
	vim.api.nvim_set_current_line(line)
	vim.bo.modified = false
	vim.api.nvim_win_set_cursor(0, { 1, 0 })
	notice = nil
	vim.api.nvim_feedkeys(keys, "xt", false)
	local actual = vim.api.nvim_buf_get_name(0)
	assert(actual == expected, line .. " opened " .. actual .. " instead of " .. expected)
end

local ok, err = pcall(function()
	vim.cmd.cd(root)
	check('"./setup.sh"', "4lgx", script)
	check("![diagram](setup.png)", "15lgx", asset)
	check("setup notes %.txt", "0v$gx", spaced)
	check("file://" .. script, "0v$gx", script)
	check("missing.png", "gx", source)
	assert(notice and notice:find("ENOENT", 1, true), "expected local filesystem error, got " .. tostring(notice))
	check("https://example.invalid", "gx", source)
	assert(notice and notice:find("specific opener error", 1, true), "expected opener stderr, got " .. tostring(notice))
end)
vim.cmd.cd(repo)
vim.fn.delete(root, "rf")
assert(ok, err)
print("gx regression checks passed")
