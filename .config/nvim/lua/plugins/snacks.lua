-- Apply to scans (files/grep) and results (git files, buffers, LSP, etc.).
-- Keep these excluded even when a picker includes hidden or ignored files.
local project_scope = require("config.project_scope")

return {
  {
    "folke/snacks.nvim",
    priority = 1000,
    lazy = false,
    init = function()
      if vim.env.TERM_PROGRAM ~= "rex" then
        return
      end
      local group = vim.api.nvim_create_augroup("RexImageBuffers", { clear = true })
      vim.api.nvim_create_autocmd("BufHidden", {
        group = group,
        callback = function(ev)
          if vim.bo[ev.buf].filetype == "image" then
            -- Explicitly release standalone previews when the last window leaves them.
            require("snacks").image.placement.clean(ev.buf)
            vim.b[ev.buf].rex_image_hidden = true
          end
        end,
      })
      vim.api.nvim_create_autocmd("BufWinEnter", {
        group = group,
        callback = function(ev)
          if vim.b[ev.buf].rex_image_hidden then
            vim.b[ev.buf].rex_image_hidden = nil
            require("snacks").image.buf.attach(ev.buf)
          end
        end,
      })
    end,
    config = function(_, opts)
      local snacks = require("snacks")
      snacks.setup(opts)
      if vim.env.TERM_PROGRAM == "rex" then
        -- Snacks doesn't detect Rex's Kitty Unicode placeholders on its own.
        table.insert(snacks.image.terminal.envs(), 1, {
          name = "rex",
          env = { TERM_PROGRAM = "^rex$" },
          supported = true,
          placeholders = true,
        })
      end
    end,
    ---@module 'snacks'
    ---@type snacks.Config
    opts = {
      animate = {
        enabled = true,
        style = "out",
        easing = "linear",
        duration = {
          step = 20, -- ms per step
          total = 100, -- maximum duration
        },
      },
      indent = {
        enabled = true,
        step = 1,
        only_scope = true,
        only_current = true,
        hl = "SnacksIndent",
      },
      scope = { enabled = false },
      input = { enabled = true },
      image = {
        enabled = true,
        -- Keep headings and other text styling in render-markdown; Snacks draws the images.
        doc = { enabled = true, inline = true, float = false },
        convert = { notify = true },
      },
      picker = {
        enabled = true,
        ui_select = true,
        exclude = project_scope.excluded_dirs,
        filter = {
          filter = function(item)
            if type(item.file) ~= "string" then
              return true
            end
            return not project_scope.is_dependency(item.file)
          end,
        },
      },
      notifier = {
        enabled = true,
        timeout = 2000,
        style = "compact",
        padding = false,
        icons = {
          error = "",
          warn = "",
          info = "",
          debug = "",
          trace = "",
        },
      },
    },
    keys = {
      -- find
      {
        "<leader>fp",
        function()
          Snacks.picker.files(project_scope.file_picker_options())
        end,
        desc = "[F]inder: Find [p]roject files in directory",
      },
      {
        "<leader>ff",
        function()
          Snacks.picker.git_files({ cwd = vim.fn.getcwd() })
        end,
        desc = "[F]inder: Find [f]iles in git project",
      },
      {
        "<leader>lo",
        function()
          Snacks.picker.lsp_symbols()
        end,
        desc = "[L]SP: Find LSP symbol [o]bjects",
      },
      -- Grep
      -- NOTE: picker starts in live mode
      --       type search terms
      --       anytime, press <c-g> then do 'file:lua$', then <c-g> back
      --       now you are searching only in lua files
      {
        "<leader>fg",
        function()
          Snacks.picker.grep({ hidden = true, live = true })
        end,
        desc = "[F]inder: [G]rep search",
      },
      -- search
      {
        "<leader>fh",
        function()
          Snacks.picker.help()
        end,
        desc = "[F]inder: [H]elp Pages",
      },
      {
        "<leader>fk",
        function()
          Snacks.picker.keymaps()
        end,
        desc = "[F]inder: [K]eymaps",
      },
      {
        "<leader>fm",
        function()
          Snacks.picker.man()
        end,
        desc = "[F]inder: [M]an Pages",
      },
      -- Other
      {
        "<leader>fn",
        function()
          Snacks.picker.notifications({
            -- The stock finder forwards the picker filter table to notifier
            -- history, which expects a predicate instead.
            finder = function()
              return vim.tbl_map(function(notif)
                return {
                  text = Snacks.picker.util.text(notif, { "level", "title", "msg" }),
                  item = notif,
                  severity = notif.level,
                  preview = { text = notif.msg, ft = "markdown" },
                }
              end, Snacks.notifier.get_history({ reverse = true }))
            end,
            confirm = function(picker, item)
              picker:close()
              if not item then
                return
              end
              local title = item.item.title or ""
              local content = (title ~= "" and (title .. "\n") or "") .. item.item.msg
              vim.fn.setreg("+", content)
            end,
          })
        end,
        desc = "[F]inder: Find [n]otifications",
      },
      {
        "<leader>ft",
        function()
          Snacks.picker.todo_comments({ hidden = true })
        end,
        desc = "[F]inder: [T]odo comments",
      },
      {
        "<leader>gg",
        function()
          -- Keep the regular LazyGit theme and settings; only embedded sessions use remote editing.
          local config_files = vim.env.LG_CONFIG_FILE
          if not config_files or config_files == "" then
            local config_dir = vim.trim(vim.fn.system({ "lazygit", "-cd" }))
            if vim.v.shell_error ~= 0 or config_dir == "" then
              vim.notify("Could not find the LazyGit config directory", vim.log.levels.ERROR)
              return
            end
            config_files = vim.fs.joinpath(config_dir, "config.yml")
          end
          local embedded_config = vim.api.nvim_get_runtime_file("lazygit.yml", false)[1]
          if not embedded_config then
            vim.notify("Could not find the Neovim LazyGit config", vim.log.levels.ERROR)
            return
          end
          Snacks.lazygit({
            configure = false,
            args = { "--use-config-file", config_files .. "," .. embedded_config },
          })
        end,
        desc = "[G]it: Lazygit",
      },
      {
        "<leader>gr",
        function()
          Snacks.picker.git_log()
        end,
        desc = "[G]it: Log [r]epo",
      },
      {
        "<leader>gf",
        function()
          Snacks.picker.git_log_file()
        end,
        desc = "[G]it: Log [f]ile",
      },
      {
        "<leader>gl",
        function()
          Snacks.picker.git_log_line()
        end,
        desc = "[G]it: Log [l]ine",
      },
      {
        "<leader>gl",
        function()
          local start_line = vim.fn.line("v")
          local end_line = vim.fn.line(".")
          if start_line > end_line then
            start_line, end_line = end_line, start_line
          end
          local file = vim.fn.expand("%:.")
          -- Exit visual mode before opening terminal
          vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes("<Esc>", true, false, true), "x", false)
          local Terminal = require("toggleterm.terminal").Terminal
          local line_range = vim.fn.shellescape(start_line .. "," .. end_line .. ":" .. file)
          local git_log = Terminal:new({
            cmd = "git log -L " .. line_range .. " | delta --dark --paging=always",
            direction = "float",
            float_opts = { border = "rounded" },
            close_on_exit = false,
          })
          git_log:toggle()
        end,
        mode = "v",
        desc = "[G]it: Log [l]ine range",
      },
    },
  },
}
