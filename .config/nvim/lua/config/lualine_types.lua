---@meta

-- lualine's setup() accepts an untyped table. Keep this schema limited to the
-- public configuration surface (plus the component options used in visuals.lua).
---@class DotfilesLualine.Config
---@field options? DotfilesLualine.Options
---@field sections? DotfilesLualine.Sections
---@field inactive_sections? DotfilesLualine.Sections
---@field tabline? DotfilesLualine.Sections
---@field winbar? DotfilesLualine.Sections
---@field inactive_winbar? DotfilesLualine.Sections
---@field extensions? (string|DotfilesLualine.Extension)[]

---@class DotfilesLualine.Extension
---@field sections? DotfilesLualine.Sections
---@field inactive_sections? DotfilesLualine.Sections
---@field filetypes string[]

---@class DotfilesLualine.Options
---@field icons_enabled? boolean
---@field theme? string|table<string, table<string, DotfilesLualine.Color>>
---@field component_separators? string|DotfilesLualine.Separators
---@field section_separators? string|DotfilesLualine.Separators
---@field disabled_filetypes? string[]|{statusline?: string[], winbar?: string[]}
---@field ignore_focus? string[]|fun(win: integer): boolean
---@field always_divide_middle? boolean
---@field always_show_tabline? boolean
---@field globalstatus? boolean
---@field refresh? DotfilesLualine.Refresh

---@class DotfilesLualine.Refresh
---@field statusline? integer
---@field tabline? integer
---@field winbar? integer
---@field refresh_time? integer
---@field events? string[]

---@class DotfilesLualine.Separators
---@field left? string
---@field right? string

---@class DotfilesLualine.Color
---@field fg? string
---@field bg? string
---@field gui? string

---@class DotfilesLualine.Sections
---@field lualine_a? DotfilesLualine.Component[]
---@field lualine_b? DotfilesLualine.Component[]
---@field lualine_c? DotfilesLualine.Component[]
---@field lualine_x? DotfilesLualine.Component[]
---@field lualine_y? DotfilesLualine.Component[]
---@field lualine_z? DotfilesLualine.Component[]

---@alias DotfilesLualine.Component string|DotfilesLualine.ComponentOptions|fun(): string

---@class DotfilesLualine.ComponentOptions
---@field [integer] string|function|table
---@field icon? string|{[integer]: string, align?: 'left'|'right', color?: string|DotfilesLualine.Color}
---@field icons_enabled? boolean
---@field separator? string|DotfilesLualine.Separators
---@field padding? integer|{left?: integer, right?: integer}
---@field color? string|DotfilesLualine.Color|fun(): (string|DotfilesLualine.Color)
---@field cond? fun(): boolean
---@field fmt? fun(text: string, context: table): string
---@field draw_empty? boolean
---@field type? 'stl'|'lua_expr'|'vim_fun'|'var'
---@field on_click? fun(clicks: integer, button: string, modifiers: string)
---@field icon_only? boolean
---@field icon_show? boolean
---@field indicators? string[]
---@field active_indicators? string[]
---@field no_harpoon? string
---@field path_sep? string
---@field directories? {max_depth?: integer}
---@field symbols? table<string, string>
---@field sources? (string|fun(): table<string, integer>)[]
---@field sections? string[]
---@field diagnostics_color? table<string, string|DotfilesLualine.Color>
---@field colored? boolean
---@field update_in_insert? boolean
---@field always_visible? boolean
---@field component_name? string
