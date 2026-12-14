--!strict

-- Extend the bundled skin for local widgets, including the ejected palette.
local requireModule = require
local skin = requireModule("./skin")

return skin({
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
})
