-- Rex pane navigation with tmux fallback.
return {
  {
    "smart-splits-nvim/smart-splits.nvim",
    version = "^3.0.0",
    dependencies = {
      "kwkarlwang/bufresize.nvim",
      { "smart-splits-nvim/backend-tmux", main = "smart-splits-backend-tmux", opts = {} },
    },
    lazy = false,
    config = function()
      require("bufresize").setup()
      require("smart-splits").setup({
        mux = { backend = { "config.rex_splits", "smart-splits-backend-tmux" } },
        move = { at_edge = "wrap" },
      })

      vim.keymap.set("n", "<C-h>", require("smart-splits").move_cursor_left, { noremap = true, silent = true })
      vim.keymap.set("n", "<C-j>", require("smart-splits").move_cursor_down, { noremap = true, silent = true })
      vim.keymap.set("n", "<C-k>", require("smart-splits").move_cursor_up, { noremap = true, silent = true })
      vim.keymap.set("n", "<C-l>", require("smart-splits").move_cursor_right, { noremap = true, silent = true })
    end,
  },
}
