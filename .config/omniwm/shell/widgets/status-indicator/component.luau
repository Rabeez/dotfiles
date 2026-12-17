--!strict

local requireModule = require
local look = requireModule("../lib/look")

local function glyph(text: string, color: Color): Element
    return ui.text({ text = text .. " ", font = "Maple Mono NF", size = 12, color = color, dx = 3 })
end

local function render(ctx: Context): Element
    local provider = ctx.instance and ctx.instance.provider
    if not provider or provider.status ~= "running" then
        return ui.box({ w = 0, h = 0 })
    end

    local state = provider.state
    local icons: { Element } = {}
    local lines = { "Status Indicators" }
    local vpnApps = {}
    if state.windscribe == "yes" then
        table.insert(vpnApps, "Windscribe")
    end
    if state.proton == "yes" then
        table.insert(vpnApps, "Proton VPN")
    end
    local connected = state.connected == "yes"
    if #vpnApps > 0 then
        local status = if connected then "on" else "off"
        table.insert(lines, "vpn: " .. status .. " (" .. table.concat(vpnApps, ", ") .. ")")
    end
    if state.annotate == "yes" then
        table.insert(icons, glyph("󰽉", if state.overlay == "yes" then "blue" else "foreground/0.5"))
        table.insert(lines, "annotation running")
    end
    if #vpnApps > 0 then
        table.insert(icons, glyph("󰖂", if connected then "green" else "foreground/0.5"))
    end
    if state.tailscale == "yes" then
        local on = state.tailscale_on == "yes"
        table.insert(icons, glyph("󱠾", if on then "green" else "foreground/0.5"))
        table.insert(lines, if on then "tailscale: on" else "tailscale: off")
    end
    if state.keepbusy == "yes" then
        table.insert(icons, glyph("󰒳", "orange"))
        table.insert(lines, "system kept on")
    end
    if #icons == 0 then
        return ui.box({ w = 0, h = 0 })
    end
    local props: Props = {
        -- The glyph's trailing space supplies most of the 6 pt visual gap.
        gap = 2 * look.scale(ctx),
        hover = look.hover,
        menu = true,
        help = table.concat(lines, "\n"),
        table.unpack(icons),
    }
    return look.bar(ctx, props)
end

return { views = { bar = render } }
