--!strict
-- SPDX-License-Identifier: GPL-2.0-only
-- Copyright (C) 2026 OmniNull — https://github.com/OmniNull/OmniWM

-- OmniShell supplies its bundled libraries inside each widget package.
local requireModule = require
local look = requireModule("../lib/look")
local bluetooth = requireModule("../lib/bluetooth")

local function openMenu()
    omniwm.invokeFlexCommand("Open Bluetooth Menu")
end

function render(ctx: Context): Element
    local state = bluetooth.state(ctx)
    if not state then
        return ui.box({ w = 0, h = 0 })
    end
    return look.bar(ctx, {
        onClick = openMenu,
        help = state.help,
        bluetooth.glyph(state, look.px(ctx, "barSymbol")),
    })
end
