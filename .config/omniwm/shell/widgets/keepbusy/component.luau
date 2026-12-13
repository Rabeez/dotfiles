--!strict

local function render(ctx: Context): Element
    local provider = ctx.instance and ctx.instance.provider
    if not provider or provider.status ~= "running" or provider.state.active ~= "yes" then
        return ui.row({})
    end
    local icon = { text = "󰒳 ", font = "Maple Mono NF", size = 12, color = "orange" } :: TextProps
    return ui.row({ h = 22, help = "KeepBusy is active", ui.text(icon) })
end

return { views = { bar = render } }
