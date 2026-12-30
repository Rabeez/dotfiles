--!strict
local requireModule = require
local look = requireModule("../lib/look")

local FONT = "Maple Mono NF"

local function render(ctx: Context): Element
    local provider = ctx.instance and ctx.instance.provider
    local state = if provider then provider.state.outdated else nil
    local count = if state and type(state.count) == "number" then tostring(state.count) else "—"
    local failed = state and state.failed == true
    local refreshing = state and state.refreshing == true
    local children: { Element } = {}
    if refreshing or failed then
        table.insert(
            children,
            ui.text({ text = if refreshing then " " else " ", font = FONT, size = 12, color = "yellow" })
        )
    end
    table.insert(children, ui.text({ text = " ", font = FONT, size = 12 }))
    table.insert(children, ui.text({ text = count, font = FONT, size = 12 }))
    return look.bar(ctx, {
        gap = 0,
        hover = look.hover,
        help = if refreshing
            then "Homebrew outdated\nRefreshing…"
            elseif failed then "Homebrew outdated\nCheck failed · Click to retry"
            else "Homebrew outdated",
        onClick = function()
            if not refreshing and provider and provider.status == "running" then
                local _, err = omniwm.provider.send("refresh", {}, nil, nil)
                if err then
                    omniwm.log(err)
                end
            end
        end,
        table.unpack(children),
    })
end

return { views = { bar = render } }
