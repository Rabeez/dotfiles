local M = {}

-- Packages consumed directly by formatters, linters, and editor commands.
-- LSP-only packages are installed by mason-lspconfig in lua/plugins/lsp.lua.
M.tools = {
  "clang-format",
  "glow",
  "jsonlint",
  "mdformat",
  "prettierd",
  "shellcheck", -- used by bash-language-server
  "shfmt",
  "sleek",
  "stylua",
  "swiftformat",
  "swiftlint",
  "tombi", -- Both the TOML formatter and language server.
  "vale", -- prose linting, not formatting
  {
    "xcode-build-server",
    condition = function()
      return vim.fn.has("mac") == 1
    end,
  },
}

function M.setup()
  require("mason").setup({
    pip = { install_args = { "--index-url", "https://pypi.org/simple" } },
    ui = {
      border = "rounded",
      icons = {
        package_installed = " ",
        package_pending = " ",
        package_uninstalled = " ",
      },
    },
  })
  require("mason-tool-installer").setup({ ensure_installed = M.tools })
end

return M
