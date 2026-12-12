return {
  "folke/which-key.nvim",
  event = "VeryLazy",
  keys = {
    {
      "<leader>?",
      function()
        require("which-key").show({ global = true })
      end,
      mode = { "n", "x" },
      desc = "Show keymaps for current mode",
    },
  },
  config = function()
    local wk = require("which-key")
    wk.setup({
      preset = "modern",
      win = {
        border = "rounded",
        width = 0.6,
      },
    })
    wk.add({
      -- `x` covers characterwise, linewise, and blockwise Visual mode.
      -- Register labels and icons only; actual mappings keep their own modes.
      mode = { "n", "x" },
      { "<leader>l", group = "[L]SP", icon = { icon = "", color = "purple" } },
      { "<leader>g", group = "[G]it", icon = { icon = "󰊢", color = "red" } },
      { "<leader>e", group = "File [e]xplorer", icon = { icon = "", color = "azure" } },
      { "<leader>d", group = "[D]ebugger", icon = { icon = "", color = "purple" } },
      { "<leader>f", group = "fuzzy [f]inder", icon = { icon = "", color = "azure" } },
      { "<leader>s", mode = "n", group = "[S]pelling", icon = { icon = "", color = "yellow" } },
      { "<leader>h", group = "[H]arpoon", icon = { icon = "", color = "azure" } },
      { "<leader>m", group = "[M]olten", icon = { icon = "󰺿", color = "purple" } },
      { "<leader>a", group = "Pi Workbench", icon = { icon = require("pi_workbench").icons.robot, color = "yellow" } },
      { "<leader>ae", icon = { icon = "", color = "yellow" } },
      { "<leader>aq", icon = { icon = "", color = "yellow" } },
      { "<leader>t", group = "[T]erminal", icon = { icon = "", color = "green" } },
      { "<leader>u", group = "[U]tilities", icon = { icon = "󱁤", color = "yellow" } },
      { "<leader>r", group = "[R]unner", icon = { icon = "󰜎", color = "purple" } },
      { "<leader>w", group = "[W]indow", icon = { icon = "", color = "yellow" } },
      { "z", group = "Folds / View", icon = { icon = " ", color = "azure" } },
    })
  end,
}
