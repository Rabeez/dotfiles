local scope = require("config.project_scope")

return {
  dir = vim.fn.stdpath("config") .. "/local/pi-workbench",
  name = "pi-workbench",
  main = "pi_workbench",
  lazy = false,
  opts = {
    excluded_dirs = scope.excluded_dirs,
    file_picker_options = scope.file_picker_options,
    provider = "openai-codex",
    model = "gpt-6.2-sol",
    project_root = scope.root,
    save_results = true,
    save_selection = true, -- Retain the sent selection in request history.
  },
  keys = {
    { "<leader>af", "<cmd>PiFix<cr>", desc = "[F]ix diagnostic under cursor" },
    { "<leader>ae", "<cmd>PiEdit<cr>", desc = "[E]dit at cursor" },
    {
      "<leader>ae",
      function()
        require("pi_workbench").edit()
      end,
      mode = "x",
      desc = "[E]dit selection",
    },
    {
      "<leader>aq",
      function()
        require("pi_workbench").ask("selection")
      end,
      mode = "x",
      desc = "Ask [q]uestion about selection",
    },
    { "<leader>aq", "<cmd>PiAsk project<cr>", desc = "Ask project [q]uestion" },
    { "<leader>al", "<cmd>PiLocate<cr>", desc = "[L]ocate → quickfix" },
    { "<leader>av", "<cmd>PiView<cr>", desc = "[V]iew result or edit proposal" },
    { "<leader>ah", "<cmd>PiHistory<cr>", desc = "Project [h]istory" },
    { "<leader>as", "<cmd>PiStatus<cr>", desc = "Pi [s]tatus" },
    { "<leader>ap", "<cmd>PiPromote<cr>", desc = "[P]romote thread to Rex" },
  },
}
