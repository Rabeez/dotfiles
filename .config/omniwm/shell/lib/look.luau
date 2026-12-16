--!strict

-- Extend the bundled skin for local widgets, including the ejected palette.
local requireModule = require
local skin = requireModule("./skin")

local look = table.clone(skin({
    capsules = true,
    commandPalettePanel = function(
        _ctx: Context,
        props: {
            radius: number?,
            material: Material?,
            fill: Color?,
            border: Color?,
            borderWidth: number?,
            center: boolean?,
            [number]: Element,
        }
    ): Element
        props.radius = 28
        props.material = "none"
        props.fill = "elevatedSurface"
        props.border = "border"
        props.borderWidth = 1
        props.center = false
        return ui.column(props)
    end,
}))

local bar = look.bar :: (Context, Props) -> Element
look.bar = function(ctx: Context, props: Props): Element
    local style = ctx.data.bar.style
    -- The host already inserts 8 points between slots. Keep the flat bar's
    -- hover targets padded without doubling that gap with the stock skin.
    if props.pad == nil and style and not style.vertical and not style.backgrounds then
        props.pad = 2 * look.scale(ctx)
    end
    return bar(ctx, props)
end

return look
