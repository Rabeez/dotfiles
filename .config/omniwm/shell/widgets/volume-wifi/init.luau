--!strict
-- OmniShell supplies its bundled libraries at ../lib inside each widget package.
local requireModule = require
local look = requireModule("../lib/look")
local audio = requireModule("../lib/audio")
local wifi = requireModule("../lib/wifi")

local function openVolume(ctx: Context, _event: Event)
    ctx.state.panel = "volume"
    omniwm.run("shell toggle volume-wifi")
end

local function openWifi(ctx: Context, _event: Event)
    ctx.state.panel = "wifi"
    omniwm.run("shell toggle volume-wifi")
end

function render(ctx: Context): Element
    local m = audio.state(ctx)
    local scale = look.scale(ctx)
    local style = ctx.data.bar.style
    if not style then
        return ui.box({ w = 0, h = 0 })
    end
    local vertical = style.vertical
    local props: Props = {
        key = "volume",
        gap = if vertical then 1 else 5 * scale,
        onClick = openVolume,
        onScroll = audio.scroll,
        help = omniwm.l10n("Volume"),
        look.barGlyph(ctx, { name = m.symbol, size = 14 * scale }),
    }
    if m.volume then
        props[2] = look.text({
            text = if vertical then tostring(m.volume) else m.percent,
            size = (if vertical then 10 else 13) * scale,
            reserve = if vertical then "100" else ctx.format.percent(1),
        })
    end

    local wifiButton = wifi.bar(ctx)
    if wifi.state(ctx) then
        wifiButton.key = "wifi"
        wifiButton.onClick = openWifi
    end
    -- Keep each control's internal padding; remove the extra 8pt widget-slot gap.
    local group: Props = { gap = 0, look.bar(ctx, props), wifiButton }
    return if vertical then ui.column(group) else ui.row(group)
end

function popout(ctx: Context): Element
    if ctx.state.panel == "wifi" then
        return wifi.popout(ctx)
    end
    local model = audio.model(ctx)
    local audioPanel = look.audioPanel :: ((Context, any) -> Element)?
    if audioPanel then
        return audioPanel(ctx, model)
    end
    return look.panel(ctx, { w = look.width + 28, audio.content(ctx, nil, model) })
end
