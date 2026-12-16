--!strict
-- SPDX-License-Identifier: GPL-2.0-only
-- Copyright (C) 2026 OmniNull — https://github.com/OmniNull/OmniWM

-- OmniShell supplies its bundled libraries inside each widget package.
local requireModule = require
local look = requireModule("../lib/look")
local battery = requireModule("../lib/battery")

local function warningCell(level: number, text: string, w: number, h: number, tint: string): Element
    local body: Props = {
        w = w,
        h = h,
        radius = h * 0.3,
        border = "foreground/0.45",
        borderWidth = 1,
        ui.box({
            align = "leading",
            dx = 2,
            w = math.max(1.5, (w - 4) * level / 100),
            h = h - 4,
            radius = (h - 4) * 0.3,
            fill = tint .. "/0.65",
        }),
        look.text({ text = text, size = h * 0.72, weight = "semibold" }),
    }
    return ui.row({
        gap = 1,
        ui.stack(body),
        ui.box({ w = math.max(1.5, h * 0.14), h = h * 0.4, radius = h * 0.07, fill = "foreground/0.45" }),
    })
end

function render(ctx: Context): Element
    local state = battery.state(ctx)
    if not state then
        return ui.box({ w = 0, h = 0 })
    end
    local warningTint = if state.level <= 15 then "red" elseif state.level <= 25 then "yellow" else nil
    if warningTint then
        state.tint = warningTint
    end
    local behaviour = { onClick = ui.popout, help = state.percent }
    local customBar = look.batteryDetailsBar :: ((Context, typeof(state)) -> Element)?
    local button: Element? = if customBar then customBar(ctx, state) else nil
    if not button then
        local scale = look.scale(ctx)
        local props = table.clone(behaviour)
        if state.plugged then
            props[#props + 1] = ui.symbol({
                name = "bolt.fill",
                w = 10 * scale,
                h = 12 * scale,
                color = if state.charging then "green" else "foreground",
            })
        end
        -- The bar already has a separate bolt; keep the stock cell's bolt in the popout only.
        local cell = table.clone(state)
        cell.charging = false
        cell.plugged = false
        if ctx.data.bar.style and ctx.data.bar.style.vertical then
            props.gap = scale
            props.pad = 2 * scale
            props[#props + 1] = battery.cell(cell, 17 * scale, 10 * scale)
            props[#props + 1] = look.text({ text = state.text, size = 10 * scale })
        elseif state.mode == "inside" then
            props.gap = if state.plugged then 0 else nil
            -- The stock numbered cell uses 22% fill; keep that for normal charge.
            props[#props + 1] = if warningTint
                then warningCell(state.level, state.text, 30 * scale, 15 * scale, warningTint)
                else battery.cell(cell, 30 * scale, 15 * scale, state.text)
        else
            props[#props + 1] = battery.cell(cell, 23 * scale, 12 * scale)
            if state.mode == "beside" then
                props[#props + 1] = look.text({ text = state.percent, size = 13 * scale, reserve = state.reserve })
            end
        end
        button = look.bar(ctx, props)
    end
    local result = button :: Element
    result.onClick = nil
    result.popout = true
    result.help = behaviour.help
    return result
end

function popout(ctx: Context): Element
    return battery.popout(ctx)
end
