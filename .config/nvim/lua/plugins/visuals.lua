return {
  {
    "echasnovski/mini.icons",
    version = false,
    lazy = false,
    priority = 100,
    opts = {},
    init = function()
      -- Provide nvim-web-devicons compatibility for plugins that require it
      package.preload["nvim-web-devicons"] = function()
        require("mini.icons").mock_nvim_web_devicons()
        return package.loaded["nvim-web-devicons"]
      end
    end,
  },
  -- {
  --   "rcarriga/nvim-notify",
  --   config = function()
  --     local nvim_notify = require("notify")
  --     nvim_notify.setup({
  --       timeout = 2000,
  --       render = "wrapped-compact",
  --       fps = 60,
  --       stages = "static",
  --     })
  --     vim.notify = nvim_notify
  --   end,
  -- },
  -- {
  --   "lukas-reineke/indent-blankline.nvim",
  --   main = "ibl",
  --   ---@module "ibl"
  --   ---@type ibl.config
  --   opts = {},
  --   config = function()
  --     require("ibl").setup({
  --       scope = {
  --         show_start = false,
  --         show_end = false,
  --       },
  --     })
  --   end,
  -- },
  {
    "nvim-lualine/lualine.nvim",
    dependencies = {
      "echasnovski/mini.icons",
      "bwpge/lualine-pretty-path",
      "letieu/harpoon-lualine",
    },
    config = function()
      local project_diagnostics = require("config.project_diagnostics")
      local spelling = require("config.spelling")
      local multicursor_ns = vim.fn.exists("+follow") == 1 and vim.api.nvim_create_namespace("nvim.multicursor")

      local function multicursor_status()
        if not multicursor_ns then
          return ""
        end
        local count = #vim.api.nvim_buf_get_extmarks(0, multicursor_ns, 0, -1, {})
        if count == 0 then
          return ""
        end
        return ("MC%d%s"):format(count, vim.bo.follow and "+" or "")
      end

      -- Noice exposes the macro recording message as a mode status.
      local mode = require("noice").api.status.mode
      local function mode_status()
        local recording = mode.has() and mode.get() or ""
        local multicursor = multicursor_status()
        if recording == "" or multicursor == "" then
          return recording .. multicursor
        end
        return recording .. "  " .. multicursor
      end

      ---Check number of available tool updates in Mason
      ---https://github.com/williamboman/mason.nvim/discussions/1535
      ---@return string
      local function lualine_mason_updates()
        local registry = require("mason-registry")
        local installed_packages = registry.get_installed_package_names()
        local packages_outdated = 0

        for _, pkg_name in ipairs(installed_packages) do
          local pkg = registry.get_package(pkg_name)
          if pkg then
            local ok_installed, installed_version = pcall(pkg.get_installed_version, pkg)
            local ok_latest, latest_version = pcall(pkg.get_latest_version, pkg)
            if ok_installed and ok_latest and installed_version ~= latest_version then
              packages_outdated = packages_outdated + 1
            end
          end
        end

        return packages_outdated > 0 and tostring(packages_outdated) or ""
      end

      ------Check number of attached LSP clients
      ------@return (integer | string)
      ---local function lualine_lsp_count()
      ---  local attached_clients = vim.lsp.get_clients({ bufnr = 0 })
      ---  local count = vim.tbl_count(attached_clients)
      ---  return count > 0 and count or ""
      ---end
      ---
      ------Check number of attached Conform formatters
      ------@return (integer | string)
      ---local function lualine_formatters_count()
      ---  local formatters = require("conform").list_formatters_to_run(0)
      ---  local count = vim.tbl_count(formatters)
      ---  return count > 0 and count or ""
      ---end
      ---
      ------Check number of attached nvim-lint linters
      ------@return (integer | string)
      ---local function lualine_linters_count()
      ---  -- This seems to always return empty table so....
      ---  local linters = require("lint").get_running()
      ---  local count = vim.tbl_count(linters)
      ---  return count > 0 and count or ""
      ---end

      ---@type DotfilesLualine.ComponentOptions
      local pretty_path = {
        "pretty_path",
        icon_show = false,
        path_sep = "",
        directories = {
          max_depth = 4,
        },
        symbols = {
          modified = "",
          newfile = "",
        },
      }

      local harpoon_indicators = {}
      local harpoon_active_indicators = {}
      for i = 1, vim.g.harpoon_max_files do
        table.insert(harpoon_indicators, string.format(" %d", i))
        table.insert(harpoon_active_indicators, string.format("󰐾 %d", i))
      end

      local function get_catppuccin_palette()
        local flavour = require("catppuccin").flavour or vim.g.catppuccin_flavour or "mocha"
        return require("catppuccin.palettes").get_palette(flavour)
      end

      local tb = get_catppuccin_palette()

      -- Keep update text the same color as lualine_x.
      local function update_color()
        local fg = vim.api.nvim_get_hl(0, { name = "lualine_c_normal", link = false }).fg
        return fg and { fg = ("#%06x"):format(fg) } or {}
      end

      -- Use the actual draw result so hidden components (including diagnostics
      -- cached in insert mode) cannot leave an orphaned divider.
      local load_component = require("lualine_require").require
      ---@param options DotfilesLualine.ComponentOptions
      ---@param format fun(text: string): string
      ---@return DotfilesLualine.ComponentOptions
      local function after_draw(options, format)
        local name = options[1]
        assert(type(name) == "string" or type(name) == "function")
        local is_function = type(name) == "function"
        local base = load_component("lualine.components." .. (is_function and "special.function_component" or name))
        local component = base:extend()
        if is_function then
          function component:init(opts)
            opts[1] = name
            base.init(self, opts)
          end
        end
        function component:draw(...)
          self.status = format(base.draw(self, ...))
          return self.status
        end
        options[1] = component
        options.component_name = type(name) == "string" and name or nil
        return options
      end

      local function divider_between(glyph)
        -- Native transitions use background colors and vanish when they match.
        local divider = "%#lualine_c_normal#" .. glyph
        local pending = false
        return function(text)
          pending = text ~= ""
          return text
        end, function(text)
          if pending and text ~= "" then
            pending = false
            return divider .. text
          end
          return text
        end
      end

      local harpoon_draw, diagnostics_draw = divider_between(" ")
      local workbench_draw, updates_draw = divider_between("")
      local lazy_status = require("lazy.status")

      ---@type DotfilesLualine.Config
      local config = {
        options = {
          theme = "catppuccin-nvim",
          component_separators = { left = "", right = "" },
          section_separators = { left = "", right = "" },
          disabled_filetypes = {
            winbar = {
              "help",
              "man",
              "startify",
              "dashboard",
              "alpha",
              "packer",
              "neogitstatus",
              "NvimTree",
              "neo-tree",
              "Trouble",
              "trouble",
              "alpha",
              "lir",
              "Outline",
              "spectre_panel",
              "toggleterm",
              "qf",
              "dap-repl",
              "dapui_console",
              "dapui_watches",
              "dapui_stacks",
              "dapui_breakpoints",
              "dapui_scopes",
            },
          },
        },
        extensions = {
          "nvim-dap-ui",
          "neo-tree",
          "man",
          "lazy",
          "mason",
          "quickfix",
          "symbols-outline",
          "trouble",
          "toggleterm",
        },
        sections = {
          lualine_a = {
            { "mode", separator = { left = "", right = "" } },
          },
          lualine_b = {
            after_draw({
              "harpoon2",
              icon = "",
              indicators = harpoon_indicators,
              active_indicators = harpoon_active_indicators,
              separator = { left = "" },
              no_harpoon = "Harpoon not loaded",
              on_click = function()
                require("harpoon").ui:toggle_quick_menu(require("harpoon"):list())
              end,
            }, harpoon_draw),
          },
          lualine_c = {
            after_draw({
              "diagnostics",
              icon = " ",
              sources = { project_diagnostics.buffer_counts },
              on_click = function()
                vim.cmd("Trouble diagnostics filter.buf=0")
              end,
              symbols = { error = " ", warn = " ", info = " ", hint = " " },
            }, diagnostics_draw),
            after_draw({
              "diagnostics",
              icon = " ",
              sources = { project_diagnostics.project_counts },
              on_click = function()
                vim.cmd("Trouble diagnostics")
              end,
              symbols = { error = " ", warn = " ", info = " ", hint = " " },
            }, diagnostics_draw),
            after_draw({
              function()
                local count = spelling.count(0)
                return count > 0 and tostring(count) or ""
              end,
              icon = " ",
              on_click = spelling.open_quickfix,
              color = function()
                return { fg = tb.yellow }
              end,
            }, diagnostics_draw),
            after_draw({ mode_status, color = { fg = tb.yellow } }, diagnostics_draw),
          },
          lualine_x = { after_draw(require("pi_workbench").lualine_integration(), workbench_draw) },
          lualine_y = {
            after_draw({
              -- https://github.com/williamboman/mason.nvim/discussions/1535
              lualine_mason_updates,
              icon = "",
              color = update_color,
              on_click = function()
                vim.cmd("Mason")
              end,
            }, updates_draw),
            after_draw({
              lazy_status.updates,
              cond = lazy_status.has_updates,
              color = update_color,
              on_click = function()
                vim.cmd("Lazy")
              end,
            }, updates_draw),
          },
          lualine_z = {},
        },
        inactive_sections = {
          lualine_a = {},
          lualine_b = {},
          lualine_c = {},
          lualine_x = {},
          lualine_y = {},
          lualine_z = {},
        },
        winbar = {
          lualine_c = { { "filetype", icon_only = true }, pretty_path },
          lualine_x = {},
          lualine_y = {},
        },
        inactive_winbar = {
          lualine_c = { { "filetype", icon_only = true }, pretty_path },
        },
      }
      require("lualine").setup(config)

      -- Refresh the palette for the spelling component when the colorscheme changes.
      vim.api.nvim_create_autocmd("ColorScheme", {
        callback = function()
          tb = get_catppuccin_palette()
        end,
      })
    end,
  },
  {
    "folke/noice.nvim",
    event = "VeryLazy",
    opts = {
      -- add any options here
      on_open = function(win)
        vim.api.nvim_win_set_config(win, { focusable = false })
      end,
    },
    dependencies = {
      -- if you lazy-load any plugin below, make sure to add proper `module="..."` entries
      "MunifTanjim/nui.nvim",
      -- OPTIONAL:
      --   `nvim-notify` is only needed, if you want to use the notification view.
      --   If not available, we use `mini` as the fallback
      -- "rcarriga/nvim-notify",
    },
    config = function()
      require("noice").setup({
        -- Disable cmdline suggestions since cmp-cmdline is used instead
        popupmenu = {
          enabled = true,
          backend = "nui",
        },
        lsp = {
          -- override markdown rendering so that **cmp** and other plugins use **Treesitter**
          override = {
            ["vim.lsp.util.convert_input_to_markdown_lines"] = true,
            ["vim.lsp.util.stylize_markdown"] = true,
            ["cmp.entry.get_documentation"] = true, -- requires hrsh7th/nvim-cmp
          },
          signature = {
            enabled = true,
          },
        },
        -- you can enable a preset for easier configuration
        presets = {
          bottom_search = true, -- use a classic bottom cmdline for search
          command_palette = true, -- position the cmdline and popupmenu together
          long_message_to_split = true, -- long messages will be sent to a split
          inc_rename = true, -- enables an input dialog for inc-rename.nvim
          lsp_doc_border = true, -- add a border to hover docs and signature help
        },
      })
    end,
    -- vim.keymap.set("n", "<Esc>", function()
    -- 	require("notify").dismiss()
    -- end, { desc = "dismiss notify popup and clear hlsearch" }),
  },
  {
    "folke/zen-mode.nvim",
    opts = {},
  },
  -- {
  -- 	-- Highlight word instances under cursor
  -- 	"RRethy/vim-illuminate",
  -- },
  -- {
  -- 	"rachartier/tiny-inline-diagnostic.nvim",
  -- 	event = "VeryLazy", -- Or `LspAttach`
  -- 	priority = 1000, -- needs to be loaded in first
  -- 	config = function()
  -- 		-- Need to disable default virtual text diagnostic messages
  -- 		vim.diagnostic.config({ virtual_text = false })
  -- 		require("tiny-inline-diagnostic").setup({
  -- 			preset = "modern",
  -- 			options = {
  -- 				show_source = true,
  -- 				multiple_diag_under_cursor = true,
  -- 				multilines = true,
  -- 				show_all_diags_on_cursorline = true,
  -- 				-- format = function(diagnostic)
  -- 				-- 	return diagnostic.message .. " <" .. diagnostic.source .. ">"
  -- 				-- end,
  -- 			},
  -- 		})
  -- 	end,
  -- },
  -- {
  --   "tadaa/vimade",
  --   opts = {
  --     ncmode = "windows",
  --     fadelevel = 0.7,
  --   },
  -- },
}
