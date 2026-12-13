-- Share the editor's mappings, commands, plugins, and installed parsers.
local editor_config = vim.fs.joinpath(vim.fs.dirname(vim.fn.stdpath("config")), "nvim")
local editor_data = vim.fs.joinpath(vim.fs.dirname(vim.fn.stdpath("data")), "nvim")
local plugin_root = vim.fs.joinpath(editor_data, "lazy")
if not vim.uv.fs_stat(vim.fs.joinpath(plugin_root, "lazy.nvim")) then
  io.stderr:write("mdview: start the main Neovim profile first to install its plugins and parsers\n")
  vim.cmd.cquit()
end
vim.opt.rtp:append(editor_config)

require("config.core")
require("config.keymaps")

require("config.lazy").setup({
  root = plugin_root,
  local_spec = false,
  install = { missing = false },
  checker = { enabled = false },
  performance = {
    rtp = { paths = { editor_config, vim.fs.joinpath(editor_data, "site"), vim.fs.joinpath(editor_config, "after") } },
  },
  -- Keep these plugins installed for the editor, but don't start them in the reader.
  spec = {
    { import = "plugins" },
    { "nvim-lualine/lualine.nvim", cond = false },
    { "mason-org/mason-lspconfig.nvim", cond = false },
    { "mfussenegger/nvim-lint", cond = false },
    { "goolord/alpha-nvim", cond = false },
    { "dariuscorvus/tree-sitter-language-injection.nvim", cond = false },
    { "nvim-treesitter/nvim-treesitter", opts = { install_parsers = false } },
    { "nvim-treesitter/nvim-treesitter-context", opts = { enable = false } },
    { "folke/snacks.nvim", opts = { indent = { enabled = false }, words = { enabled = false } } },
    { "MeanderingProgrammer/render-markdown.nvim", opts = { anti_conceal = { enabled = false } } },
    { name = "pi-workbench", dir = vim.fs.joinpath(editor_config, "local", "pi-workbench") },
  },
})

-- The reader shares editor commands, but does not start prose spellchecking.
require("config.custom")
vim.opt.spell = false

vim.opt.laststatus = 0
vim.opt.winbar = ""
vim.opt.showtabline = 0
vim.opt.number = true
vim.opt.relativenumber = false
vim.opt.cursorline = false
vim.opt.cursorcolumn = false
vim.opt.wrap = true
vim.opt.linebreak = true
vim.opt.modeline = false
vim.opt.undofile = false

-- Match the Markdown extensions accepted by mdview, including uppercase names.
vim.filetype.add({
  pattern = {
    [".*%.[mM][dD]"] = "markdown",
    [".*%.[mM][kK][dD]"] = "markdown",
    [".*%.[mM][kK][dD][nN]"] = "markdown",
    [".*%.[mM][dD][oO][wW][nN]"] = "markdown",
    [".*%.[mM][aA][rR][kK][dD][oO][wW][nN]"] = "markdown",
  },
})

local group = vim.api.nvim_create_augroup("MarkdownReader", { clear = true })
vim.api.nvim_create_autocmd({ "BufReadPost", "BufNewFile" }, {
  group = group,
  callback = function(ev)
    if vim.bo[ev.buf].buftype == "" then
      vim.bo[ev.buf].readonly = true
      vim.bo[ev.buf].modifiable = false
    end
  end,
})

vim.api.nvim_create_autocmd("ColorScheme", {
  group = group,
  pattern = "catppuccin-*",
  callback = function()
    local palette = require("catppuccin.palettes").get_palette()
    vim.api.nvim_set_hl(0, "LineNr", { fg = palette.surface2 })
  end,
})

-- The global switcher writes this for startup and sends :colorscheme to live instances.
local theme_file = vim.fs.joinpath(editor_config, "colorscheme")
local scheme = vim.fn.filereadable(theme_file) == 1 and vim.fn.readfile(theme_file, "", 1)[1]
vim.cmd.colorscheme(scheme == "catppuccin-latte" and scheme or "catppuccin-mocha")
