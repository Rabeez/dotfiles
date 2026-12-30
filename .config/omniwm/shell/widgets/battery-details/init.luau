--!strict
-- SPDX-License-Identifier: GPL-2.0-only
-- Copyright (C) 2026 OmniNull — https://github.com/OmniNull/OmniWM

-- OmniShell supplies its bundled libraries inside each widget package.
local requireModule = require
local look = requireModule("../lib/look")
local battery = requireModule("../lib/battery")
local details = requireModule("./battery-details/details") :: { popout: (Context) -> Element }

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
    local scale = look.scale(ctx)
    local plugged = state.plugged or state.charging
    local powerStatus = if state.charging
        then "Charging"
        elseif plugged then "Plugged in · Not charging"
        else "On battery"
    local style = ctx.data.bar.style
    local vertical = style and style.vertical
    local props: Props = {
        onClick = ui.popout,
        help = state.percent .. " · " .. powerStatus,
        gap = if vertical then scale elseif plugged and state.mode == "inside" then 0 else nil,
        pad = if vertical then 2 * scale else nil,
    }
    if plugged then
        props[#props + 1] = look.glyph({
            name = "bolt.fill",
            size = 12 * scale,
            color = if state.charging then "green" else "foreground",
        })
    end
    -- Keep the bolt separate from the battery cell in every percentage mode.
    local cell = table.clone(state)
    cell.charging = false
    cell.plugged = false
    if vertical then
        props[#props + 1] = battery.cell(cell, 17 * scale, 10 * scale)
        props[#props + 1] = look.text({ text = state.text, size = 10 * scale })
    elseif state.mode == "inside" then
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
    local button = look.bar(ctx, props)
    button.onClick = function()
        omniwm.invokeFlexCommand("Sample OmniShell Stats")
    end
    button.popout = true
    return button
end

function popout(ctx: Context): Element
    return details.popout(ctx)
end
