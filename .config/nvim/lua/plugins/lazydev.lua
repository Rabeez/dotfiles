return {
  {
    "folke/lazydev.nvim",
    dependencies = {
      { "Bilal2453/luvit-meta", lazy = true },
    },
    ft = "lua",
    ---@module 'lazydev'
    ---@type lazydev.Config
    opts = {
      library = {
        { path = "snacks.nvim", words = { "Snacks", "snacks%." } },
        { path = "lazy.nvim", words = { "LazySpec", "LazyPlugin" } },
        { path = "lazydev.nvim", words = { "lazydev%.Config" } },
        { path = "blink.cmp", words = { "blink%.cmp%." } },
        { path = "conform.nvim", words = { "conform%." } },
        { path = "neo-tree.nvim", words = { "neotree%." } },
        { path = "noice.nvim", words = { "NoiceConfig" } },
        { path = "render-markdown.nvim", words = { "render%.md%." } },
        { path = "yazi.nvim", words = { "YaziConfig" } },
        { path = "${3rd}/luv/library", words = { "vim%.uv", "uv%." } },
      },
    },
  },
  { "Bilal2453/luvit-meta", lazy = true }, -- optional `vim.uv` typings
}
