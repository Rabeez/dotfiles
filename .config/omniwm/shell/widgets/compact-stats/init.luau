--!strict

local requireModule = require
local look = requireModule("../lib/look")
local details = requireModule("./compact-stats/details") :: { popout: (Context) -> Element, remember: (Context) -> () }

interval = 60

local BAR_WIDTH = 5
local BAR_HEIGHT = 13

local function reading(ctx: Context, label: string, value: number?): string
    return label .. ": " .. (if value then ctx.format.percent(math.clamp(value / 100, 0, 1)) else "Unavailable")
end

local function meter(symbol: string, value: number?): Element
    local fraction = if value then math.clamp(value / 100, 0, 1) else 0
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
    return ui.row({ gap = 2, ui.symbol(icon), ui.stack(bar) })
end

function render(ctx: Context): Element
    details.remember(ctx)
    return look.bar(ctx, {
        key = "stats",
        hover = look.hover,
        popout = true,
        onClick = function(context: Context)
            context.state.captureUntil = os.time() + 3
            omniwm.invokeFlexCommand("Sample OmniShell Stats")
        end,
        menu = true,
        help = table.concat({
            reading(ctx, "GPU", ctx.data.gpu),
            reading(ctx, "CPU", ctx.data.cpu),
            reading(ctx, "RAM", ctx.data.memory),
        }, "\n"),
        ui.row({
            gap = 6,
            meter("cube", ctx.data.gpu),
            meter("cpu", ctx.data.cpu),
            meter("memorychip", ctx.data.memory),
        }),
    })
end

function popout(ctx: Context): Element
    return details.popout(ctx)
end
