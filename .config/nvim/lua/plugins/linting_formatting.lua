return {
  {
    "catgoose/nvim-colorizer.lua",
    event = "BufReadPre",
    config = function()
      require("colorizer").setup()
    end,
  },
  {
    "MeanderingProgrammer/render-markdown.nvim",
    ft = { "markdown" },
    dependencies = { "nvim-treesitter/nvim-treesitter" },
    ---@module 'render-markdown'
    ---@type render.md.UserConfig
    opts = {
      heading = {
        width = "block",
        -- Reverse Catppuccin's built-in heading colors and keep their matching tints.
        foregrounds = {
          "RenderMarkdownH6",
          "RenderMarkdownH5",
          "RenderMarkdownH4",
          "RenderMarkdownH3",
          "RenderMarkdownH2",
          "RenderMarkdownH1",
        },
        backgrounds = {
          "RenderMarkdownH6Bg",
          "RenderMarkdownH5Bg",
          "RenderMarkdownH4Bg",
          "RenderMarkdownH3Bg",
          "RenderMarkdownH2Bg",
          "RenderMarkdownH1Bg",
        },
      },
      -- Keep front matter readable as YAML, including list markers and quoted links.
      yaml = { enabled = false },
    },
  },
  {
    "stevearc/conform.nvim",
    event = { "BufReadPre", "BufNewFile" },
    cmd = "ConformInfo",
    keys = {
      {
        "<leader>lf",
        function()
          require("conform").format({ async = true, lsp_format = "fallback" })
        end,
        mode = { "n", "x" },
        desc = "Format buffer or selection",
      },
    },
    ---@module 'conform'
    ---@type conform.setupOpts
    opts = {
      format_on_save = function(buf)
        local path = vim.fs.normalize(vim.api.nvim_buf_get_name(buf))
        if vim.g.disable_autoformat or vim.bo[buf].buftype ~= "" or path:match("/%.config/opencode/") then
          return
        end
        -- shfmt is not a Zsh formatter; don't rewrite Zsh files on save.
        if vim.bo[buf].filetype == "zsh" then
          return
        end
        return { timeout_ms = 2500, lsp_format = "fallback" }
      end,
      formatters = {
        odinfmt = { command = "odinfmt", args = { "-stdin" }, stdin = true },
        djlint = { prepend_args = { "--indent", "2" } },
        mdformat = {
          condition = function(_, ctx)
            -- The stock mdformat parser rewrites YAML delimiters as horizontal rules.
            local first_line = vim.api.nvim_buf_get_lines(ctx.buf, 0, 1, false)[1] or ""
            if not first_line:match("^%-%-%-%s*$") then
              return true
            end
            local parser = vim.treesitter.get_parser(ctx.buf, "markdown", { error = false })
            local tree = parser and parser:parse()[1]
            local first_node = tree and tree:root():named_child(0)
            return first_node ~= nil and first_node:type() ~= "minus_metadata"
          end,
        },
        injected = {
          options = {
            lang_to_ext = {
              bash = "sh",
              javascript = "js",
              latex = "tex",
              markdown = "md",
              python = "py",
              typescript = "ts",
            },
          },
        },
      },
      formatters_by_ft = {
        lua = { "stylua" },
        luau = { "stylua" },
        python = { "ruff_format" },
        rust = { "rustfmt" },
        swift = { "swiftformat" },
        go = { "goimports", "gofmt" },
        templ = { "templ" },
        javascript = { "prettierd" },
        typescript = { "prettierd" },
        typescriptreact = { "prettierd" },
        html = { "prettierd" },
        css = { "prettierd" },
        yaml = { "prettierd" },
        json = { "prettierd" },
        odin = { "odinfmt" },
        sql = { "sleek" },
        sh = { "shfmt" },
        bash = { "shfmt" },
        zsh = {}, -- syntax checks below; no Bash formatter fallback
        c = { "clang-format" },
        cpp = { "clang-format" },
        markdown = { "mdformat" },
        toml = { "taplo" },
        jinja = { "djlint" },
        ["*"] = { "injected" },
        ["_"] = { "trim_whitespace" },
      },
      notify_on_error = true,
      notify_no_formatters = true,
    },
    config = function(_, opts)
      vim.api.nvim_create_user_command("ToggleAutoFormat", function()
        vim.g.disable_autoformat = not vim.g.disable_autoformat
        vim.notify(vim.g.disable_autoformat and "Autoformat disabled" or "Autoformat enabled")
      end, { desc = "Toggle format on save" })
      require("conform").setup(opts)
    end,
  },
  {
    "mfussenegger/nvim-lint",
    event = { "BufReadPre", "BufNewFile" },
    config = function()
      local lint = require("lint")
      lint.linters_by_ft = {
        markdown = { "vale" },
        jinja = { "djlint" },
        swift = { "swiftlint" },
        zsh = { "zsh_syntax" },
      }
      -- Lint the saved file so SwiftLint can honor path-based exclusions.
      lint.linters.swiftlint = {
        cmd = "swiftlint",
        args = { "lint", "--quiet", "--force-exclude", "--reporter", "xcode" },
        stdin = false,
        ignore_exitcode = true,
        parser = require("lint.parser").from_pattern(
          "[^:]+:(%d+):(%d+): (%w+): (.+)",
          { "lnum", "col", "severity", "message" },
          { error = vim.diagnostic.severity.ERROR, warning = vim.diagnostic.severity.WARN },
          { source = "swiftlint" }
        ),
      }
      lint.linters.zsh_syntax = {
        cmd = "zsh",
        args = { "-fn", "--", "/dev/stdin" },
        stdin = true,
        stream = "stderr",
        ignore_exitcode = true,
        parser = function(output, buf)
          local diagnostics = {}
          local last = vim.api.nvim_buf_line_count(buf) - 1
          for line in output:gmatch("[^\n]+") do
            local lnum, message = line:match("^/dev/stdin:(%d+): (.+)$")
            if lnum then
              -- An unclosed construct often reports one line past the end of stdin.
              local row = math.max(0, math.min(tonumber(lnum) - 1, last))
              diagnostics[#diagnostics + 1] = {
                lnum = row,
                col = 0,
                message = message,
                source = "zsh",
                severity = vim.diagnostic.severity.ERROR,
              }
            end
          end
          return diagnostics
        end,
      }
      local group = vim.api.nvim_create_augroup("DotfilesLint", { clear = true })
      vim.api.nvim_create_autocmd({ "BufReadPost", "BufWritePost" }, {
        group = group,
        callback = function(ev)
          if vim.bo[ev.buf].buftype ~= "" or ev.file == "" then
            return
          end
          local cwd = vim.fs.dirname(vim.api.nvim_buf_get_name(ev.buf))
          vim.api.nvim_buf_call(ev.buf, function()
            -- Resolve project configuration relative to the file, not :pwd.
            for _, name in ipairs(lint.linters_by_ft[vim.bo[ev.buf].filetype] or {}) do
              local linter = lint.linters[name]
              if linter and type(linter.cmd) == "string" and vim.fn.executable(linter.cmd) == 1 then
                local lint_cwd = name == "swiftlint" and vim.fs.root(ev.buf, ".swiftlint.yml") or cwd
                lint.try_lint(name, { cwd = lint_cwd })
              else
                vim.diagnostic.reset(lint.get_namespace(name), ev.buf)
              end
            end
          end)
        end,
      })
    end,
  },
}
