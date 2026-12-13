--!strict

local function render(ctx: Context): Element
    local fullscreen: { [string]: boolean } = {}
    for name in string.gmatch(ctx.data.vars["fullscreen-workspaces"] or "", "[^,]+") do
        fullscreen[name] = true
    end

    local attention: { [string]: boolean } = {}
    local provider = ctx.instance and ctx.instance.provider
    local names = if provider and provider.status == "running" then provider.state.workspaces else nil
    for name in string.gmatch(if type(names) == "string" then names else "", "[^,]+") do
        attention[name] = true
    end

    local strip: Props = { gap = 3 }
    -- Use OmniWM’s filtered display-local list so Hide Empty Workspaces applies.
    for _, workspace in ctx.data.bar.workspaces do
        local name = workspace.name
        if string.match(name, "^[1-9]$") then
            local selected = workspace.focused
            local color = if selected
                then "accentForeground"
                elseif #workspace.windows > 0 then "foreground"
                else "mutedForeground"
            local label = { text = name, size = 12, weight = "semibold", color = color } :: TextProps
            local pill: Props = {
                h = 22,
                gap = 3,
                radius = 4,
                fill = if selected then "accent" else nil,
                hover = "foreground/0.15",
                onClick = "switch-workspace " .. workspace.id,
                help = "Focus workspace " .. name .. (if attention[name] then " — Rex agent needs attention" else ""),
                ui.box({ w = 5, h = 1 }),
                ui.text(label),
            }
            if fullscreen[name] then
                local icon = { text = "󰋲", font = "CaskaydiaCove Nerd Font", size = 12, color = color } :: TextProps
                pill[#pill + 1] = ui.text(icon)
            end
            if attention[name] then
                local icon = { text = "󰚩", font = "CaskaydiaCove Nerd Font", size = 12, color = color } :: TextProps
                pill[#pill + 1] = ui.text(icon)
            end
            pill[#pill + 1] = ui.box({ w = 5, h = 1 })
            strip[#strip + 1] = ui.row(pill)
        end
    end
    return ui.row(strip)
end

return { views = { bar = render } }
