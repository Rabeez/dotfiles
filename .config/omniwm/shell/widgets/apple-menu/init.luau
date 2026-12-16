--!strict

local requireModule = require
local look = requireModule("../lib/look")

function render(ctx: Context): Element
    local style = ctx.data.bar.style
    if not style or not style.hidesMenuBar then
        return ui.box({ w = 0, h = 0 })
    end

    local height = math.max(16, style.height - 4)
    local iconSize = math.clamp(height - 8, 14, 24)
    local icon =
        { name = "applelogo", size = iconSize, w = iconSize, h = iconSize, color = "foreground" } :: SymbolProps
    return look.bar(ctx, {
        h = height,
        onClick = "menu apple",
        help = "Apple Menu",
        hover = "foreground/0.12",
        ui.symbol(icon),
    })
end
