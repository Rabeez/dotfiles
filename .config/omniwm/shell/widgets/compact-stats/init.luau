--!strict

local requireModule = require
local renderDetails = requireModule("./compact-stats/details") :: (Context) -> Element

local BAR_WIDTH = 5
local BAR_HEIGHT = 13

local function meter(ctx: Context, label: string, symbol: string, value: number?): Element
    local fraction = if value then math.clamp(value / 100, 0, 1) else 0
    local reading = if value then ctx.format.percent(fraction) else "Unavailable"
    local icon = { name = symbol, w = 14, h = 15, size = 13, color = "foreground" } :: SymbolProps
    local bar: Props = {
        w = BAR_WIDTH,
        h = BAR_HEIGHT,
        -- A transparent track lets the menu bar background show through.
        ui.box({ w = BAR_WIDTH, h = BAR_HEIGHT }),
    }
    if fraction > 0 then
        bar[#bar + 1] = ui.box({
            w = BAR_WIDTH,
            h = BAR_HEIGHT * fraction,
            align = "bottom",
            radius = 1,
            fill = "accent",
        })
    end
    return ui.row({ gap = 2, help = label .. ": " .. reading, ui.symbol(icon), ui.stack(bar) })
end

function render(ctx: Context): Element
    return ui.row({
        key = "stats",
        h = 22,
        radius = 4,
        hover = "foreground/0.15",
        popout = true,
        ui.box({ w = 4, h = 1 }),
        ui.row({
            gap = 12,
            meter(ctx, "GPU", "cube", ctx.data.gpu),
            meter(ctx, "CPU", "cpu", ctx.data.cpu),
            meter(ctx, "RAM", "memorychip", ctx.data.memory),
        }),
        ui.box({ w = 4, h = 1 }),
    })
end

function popout(ctx: Context): Element
    return renderDetails(ctx)
end
