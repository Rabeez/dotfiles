return {
  {
    "catppuccin/nvim",
    name = "catppuccin",
    lazy = false,
    priority = 1000,
    config = function()
      require("catppuccin").setup({
        flavour = "auto",
        background = { light = "latte", dark = "mocha" },
        term_colors = true,
        transparent_background = true,
        float = {
          transparent = true,
          solid = false,
        },
        custom_highlights = function(colors)
          local highlights = {
            WinSeparator = { fg = colors.subtext1 },
            ProseSpellingUnderline = { sp = colors.yellow, underdotted = true },
            MarkdownSolidUnderline = { sp = colors.text, underline = true },
            ["@markup.italic.markdown_inline"] = { fg = colors.text },
            ["@markup.strong.markdown_inline"] = { fg = colors.teal, bold = true },
            ["@markdown.asterisk.markdown_inline"] = { fg = colors.mauve, italic = true },
          }
          -- render-markdown colors the icons and backgrounds; syntax colors the title text.
          for level = 1, 6 do
            local link = "RenderMarkdownH" .. (7 - level)
            highlights["@markup.heading." .. level .. ".markdown"] = { link = link }
            highlights["markdownH" .. level] = { link = link }
          end
          return highlights
        end,
        no_italic = true,
        integrations = {
          lualine = {
            all = function(colors)
              return {
                normal = { c = { bg = colors.surface0, fg = colors.text } },
                inactive = { c = { bg = colors.surface0, fg = colors.overlay0 } },
              }
            end,
          },
          notify = true,
          treesitter = true,
          treesitter_context = true,
          telescope = true,
          fzf = true,
          snacks = {
            enabled = true,
            indent_scope_color = "",
          },
          alpha = true,
          fidget = true,
          ufo = true,
          flash = true,
          indent_blankline = true,
          semantic_tokens = true,
          harpoon = true,
          mini = true,
          blink_cmp = true,
          markdown = true,
          render_markdown = true,
          mason = true,
          noice = true,
          dap = true,
          dap_ui = true,
          nvim_surround = true,
          lsp_trouble = true,
          gitsigns = true,
          which_key = true,
          native_lsp = {
            enabled = true,
            virtual_text = {
              errors = { "italic" },
              hints = { "italic" },
              warnings = { "italic" },
              information = { "italic" },
              ok = { "italic" },
            },
            underlines = {
              errors = { "underline" },
              hints = { "underline" },
              warnings = { "underline" },
              information = { "underline" },
              ok = { "underline" },
            },
            inlay_hints = {
              background = true,
            },
          },
        },
      })
      local function update_markdown_underline()
        local normal_mode = vim.api.nvim_get_mode().mode == "n"
        vim.api.nvim_set_hl(
          0,
          "@markdown.underscore.markdown_inline",
          normal_mode and { link = "MarkdownSolidUnderline" } or {}
        )
      end
      local group = vim.api.nvim_create_augroup("MarkdownUnderline", { clear = true })
      vim.api.nvim_create_autocmd("ColorScheme", { group = group, callback = update_markdown_underline })
      vim.api.nvim_create_autocmd("ModeChanged", {
        group = group,
        pattern = { "n:*", "*:n" },
        callback = update_markdown_underline,
      })
      update_markdown_underline()
      vim.cmd("set laststatus=3")
    end,
  },
  -- {
  --   "rebelot/kanagawa.nvim",
  --   lazy = false,
  --   priority = 1000,
  --   config = function()
  --     require("kanagawa").setup({
  --       compile = false, -- enable compiling the colorscheme
  --       undercurl = true, -- enable undercurls
  --       commentStyle = { italic = false },
  --       functionStyle = {},
  --       keywordStyle = { italic = false },
  --       statementStyle = { bold = true },
  --       typeStyle = {},
  --       transparent = false, -- do not set background color
  --       dimInactive = false, -- dim inactive window `:h hl-NormalNC`
  --       terminalColors = true, -- define vim.g.terminal_color_{0,17}
  --       colors = { -- add/modify theme and palette colors
  --         palette = {},
  --         theme = { wave = {}, lotus = {}, dragon = {}, all = {} },
  --       },
  --       overrides = function(colors) -- add/modify highlights
  --         return {}
  --       end,
  --       theme = "wave", -- Load "wave" theme
  --       background = { -- map the value of 'background' option to a theme
  --         dark = "wave", -- try "dragon" !
  --         light = "lotus",
  --       },
  --     })
  --   end,
  -- },
  -- {
  --   "EdenEast/nightfox.nvim",
  --   lazy = false,
  --   priority = 1000,
  --   config = function()
  --     require("nightfox").setup({
  --       options = {
  --         styles = {
  --           keywords = "bold",
  --         },
  --       },
  --     })
  --   end,
  -- },
  -- {
  --   "folke/tokyonight.nvim",
  --   lazy = false,
  --   priority = 1000,
  --   opts = {
  --     styles = {
  --       comments = { italic = false },
  --       keywords = { italic = false },
  --     },
  --   },
  -- },
}
