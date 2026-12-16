--!strict

local requireModule = require
local look = requireModule("../lib/look")

function render(ctx: Context): Element
    return look.bar(ctx, {
        onClick = "hidden-bar panel",
        help = "Show hidden menu bar apps",
        ui.text({ text = "•••", size = 12, color = "foreground" }),
    })
end
