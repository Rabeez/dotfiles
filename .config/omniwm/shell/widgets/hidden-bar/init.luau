--!strict
-- SPDX-License-Identifier: GPL-2.0-only
-- Copyright (C) 2026 OmniNull — https://github.com/OmniNull/OmniWM

-- Use application icons for every item. Captured status images can belong to
-- the wrong item, and the widget API cannot identify a misattributed bitmap.
local SCALE = 1.25
local ICON_SIZE = 22
local ITEM_WIDTH = 24 * SCALE
local EDGE_PADDING = 2 * SCALE

function render(_ctx: Context): Element
    return ui.row({})
end

local function glyph(item: HiddenBarItem): Element
    -- OmniWM 0.9 publishes item IDs as <bundle ID>#<status item ordinal>.
    local bundleId = string.match(item.id, "^(.+)#%d+$")
    if bundleId then
        return ui.icon({ app = bundleId, w = ICON_SIZE, h = ICON_SIZE, placeholder = "app.dashed" } :: IconProps)
    end
    return ui.symbol(
        { name = "app.dashed", w = ICON_SIZE, h = ICON_SIZE, color = "secondaryForeground" } :: SymbolProps
    )
end

local function lineRanges(widths: { number }, hidden: HiddenBar, cell: number): { { number } }
    local ranges = {}
    if hidden.vertical then
        local capacity = hidden.maxHeight > 0 and math.max(1, math.floor((hidden.maxHeight - EDGE_PADDING * 4) / cell))
            or #widths
        for first = 1, #widths, capacity do
            ranges[#ranges + 1] = { first, math.min(first + capacity - 1, #widths) }
        end
        return ranges
    end
    local first, used = 1, 0
    for index, width in ipairs(widths) do
        if index > first and hidden.maxWidth > 0 and used + width + EDGE_PADDING * 4 > hidden.maxWidth then
            ranges[#ranges + 1] = { first, index - 1 }
            first, used = index, 0
        end
        used += width
    end
    ranges[#ranges + 1] = { first, #widths }
    return ranges
end

function popout(ctx: Context)
    local hidden = ctx.data.hiddenBar
    local cell = (if hidden then hidden.cell else 20) * SCALE
    if not hidden or #hidden.items == 0 then
        return ui.stack({
            w = 140,
            h = cell + 2 * EDGE_PADDING,
            ui.text(
                { text = omniwm.l10n("No hidden items"), style = "small", color = "secondaryForeground" } :: TextProps
            ),
        })
    end
    local vertical = hidden.vertical
    local widths = {}
    for index = 1, #hidden.items do
        widths[index] = ITEM_WIDTH
    end
    local lines: Props = { gap = EDGE_PADDING, center = not vertical }
    for _, range in ipairs(lineRanges(widths, hidden, cell)) do
        local column = 0
        for index = range[1], range[2] do
            column = math.max(column, widths[index])
        end
        local edge = if vertical then ui.box({ w = 1, h = EDGE_PADDING }) else ui.box({ w = EDGE_PADDING, h = 1 })
        local line: Props = { gap = 0, edge }
        for index = range[1], range[2] do
            local item = hidden.items[index]
            local width = vertical and column or widths[index]
            line[#line + 1] = ui.stack({
                key = item.id,
                w = width,
                h = cell,
                help = item.name,
                onClick = "hidden-bar activate " .. item.id,
                ui.box({ w = width - 4, h = cell - 4, radius = 6, hover = "foreground/0.15" }),
                glyph(item),
            })
        end
        line[#line + 1] = edge
        lines[#lines + 1] = vertical and ui.column(line) or ui.row(line)
    end
    return ui.stack({ pad = EDGE_PADDING, vertical and ui.row(lines) or ui.column(lines) })
end
