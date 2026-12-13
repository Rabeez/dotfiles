--!strict

function render(ctx: Context): Element
    local style = ctx.data.bar.style
    if not style or not style.hidesMenuBar then
        return ui.box({ w = 0, h = 0 })
    end

    local height = math.max(16, style.height - 4)
    local iconSize = math.clamp(height - 8, 14, 24)
    local padding = (height - iconSize) / 2
    local icon =
        { name = "applelogo", size = iconSize, w = iconSize, h = iconSize, color = "foreground" } :: SymbolProps
    return ui.row({
        h = height,
        onClick = "menu apple",
        help = omniwm.l10n("Apple Menu"),
        hover = "foreground/0.12",
        radius = if style.transparent and style.backgrounds then height / 2 else 4,
        ui.box({ w = padding, h = 1 }),
        ui.symbol(icon),
        ui.box({ w = padding / 2, h = 1 }),
    })
end
