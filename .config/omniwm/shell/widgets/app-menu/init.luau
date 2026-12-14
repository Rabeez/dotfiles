--!strict

function render(ctx: Context): Element
    local app, style = ctx.data.menuApp, ctx.data.bar.style
    if not app or not style or not style.hidesMenuBar then
        return ui.box({ w = 0, h = 0 })
    end

    local height = math.max(16, style.height - 4)
    local iconSize = math.clamp(height - 8, 14, 24)
    local icon = {
        app = if app.bundle ~= "" then app.bundle else nil,
        pid = if app.bundle == "" then app.pid else nil,
        w = iconSize,
        h = iconSize,
        placeholder = "app.dashed",
    } :: IconProps
    local label = { text = app.name, size = 12, weight = "semibold", color = "foreground" } :: TextProps
    local button: Props = {
        h = height,
        onClick = "menu app",
        help = app.name,
        hover = "foreground/0.12",
        radius = if style.transparent and style.backgrounds then height / 2 else 4,
        ui.box({ w = 1, h = 1 }),
        ui.row({ gap = 5, ui.icon(icon), ui.text(label) } :: Props),
        ui.box({ w = 4, h = 1 }),
    }
    return ui.row(button)
end
