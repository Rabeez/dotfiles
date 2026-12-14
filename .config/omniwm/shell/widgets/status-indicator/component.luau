--!strict

local requireModule = require
local look = requireModule("../lib/look")

local function glyph(text: string, color: Color): Element
    return ui.text({ text = text, font = "Maple Mono NF", size = 12, color = color })
end

local function render(ctx: Context): Element
    local provider = ctx.instance and ctx.instance.provider
    if not provider or provider.status ~= "running" then
        return ui.box({ w = 0, h = 0 })
    end

    local state = provider.state
    local icons: { Element } = {}
    local lines = { "Status Indicators" }
    if state.windscribe == "yes" then
        local connected = state.connected == "yes"
        table.insert(lines, if connected then "vpn: on" else "vpn: off")
    end
    if state.annotate == "yes" then
        table.insert(icons, glyph("󰽉 ", if state.overlay == "yes" then "blue" else "foreground/0.5"))
        table.insert(lines, "annotation running")
    end
    if state.windscribe == "yes" then
        table.insert(icons, glyph("󰖂 ", if state.connected == "yes" then "green" else "foreground/0.5"))
    end
    if state.keepbusy == "yes" then
        table.insert(icons, glyph("󰒳 ", "orange"))
        table.insert(lines, "system kept on")
    end
    if #icons == 0 then
        return ui.box({ w = 0, h = 0 })
    end
    local props: Props = {
        gap = 2,
        hover = look.hover,
        help = table.concat(lines, "\n"),
        -- Balance the last glyph's trailing space inside the shared hover target.
        ui.box({ w = 5, h = 1 }),
        table.unpack(icons),
    }
    return look.bar(ctx, props)
end

return { views = { bar = render } }
