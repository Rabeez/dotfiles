--!strict
-- SPDX-License-Identifier: GPL-2.0-only
-- Copyright (C) 2026 OmniNull — https://github.com/OmniNull/OmniWM

-- OmniShell supplies its bundled libraries inside each widget package.
local requireModule = require
local look = requireModule("../lib/look")
local battery = requireModule("../lib/battery")

function render(ctx: Context): Element
    local state = battery.state(ctx)
    if not state then
        return ui.box({ w = 0, h = 0 })
    end
    -- The numbered cell already applies /0.22 to its fill. Reuse that opacity
    -- with the active Catppuccin palette without recoloring the text or outline.
    if state.level <= 15 then
        state.tint = "red"
    elseif state.level <= 25 then
        state.tint = "yellow"
    end
    local behaviour = { onClick = ui.popout, help = state.percent }
    local customBar = look.batteryDetailsBar :: ((Context, any) -> Props)?
    local button: Props? = if customBar then customBar(ctx, state) else nil
    if not button then
        local scale = look.scale(ctx)
        local props = table.clone(behaviour)
        if ctx.data.bar.style and ctx.data.bar.style.vertical then
            props.gap = scale
            props.pad = 2 * scale
            props[#props + 1] = battery.cell(state, 17 * scale, 10 * scale)
            props[#props + 1] = look.text({ text = state.text, size = 10 * scale })
        elseif state.mode == "inside" then
            props[#props + 1] = battery.cell(state, 30 * scale, 15 * scale, state.text)
        else
            props[#props + 1] = battery.cell(state, 23 * scale, 12 * scale)
            if state.mode == "beside" then
                props[#props + 1] = look.text({ text = state.percent, size = 13 * scale, reserve = state.reserve })
            end
        end
        button = look.bar(ctx, props)
    end
    local result = button :: Props
    result.onClick = nil
    result.popout = true
    result.help = behaviour.help
    return result :: any
end

function popout(ctx: Context): Element
    return battery.popout(ctx)
end
