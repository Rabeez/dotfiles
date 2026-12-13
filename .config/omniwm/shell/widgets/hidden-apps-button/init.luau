--!strict

function render(_ctx: Context): Element
    local label = { text = "•••", size = 12, color = "foreground" } :: TextProps
    return ui.row({
        h = 22,
        gap = 2,
        radius = 4,
        hover = "foreground/0.15",
        onClick = "hidden-bar panel",
        help = "Show hidden menu bar apps",
        ui.box({ w = 3, h = 1 }),
        ui.text(label),
        ui.box({ w = 3, h = 1 }),
    })
end
