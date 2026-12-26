--!strict
-- OmniShell supplies its bundled libraries at ../lib inside each widget package.
local requireModule = require
local look = requireModule("../lib/look")
local audio = requireModule("../lib/audio")

-- Use ordinary cubic paths instead of the bundled fan's specialized arc
-- bands. Draw the active bands in one path so a dot cannot mask the arcs.
local dot = "M10.3 19.5 Q12 17.8 13.7 19.5 Q12 21.2 10.3 19.5 Z"
local bands = {
    dot,
    "M8.0 16.9 C10.2 14.7 13.8 14.7 16.0 16.9 L14.9 18.0 C13.3 16.4 10.7 16.4 9.1 18.0 Z",
    "M5.5 14.4 C9.1 10.8 14.9 10.8 18.5 14.4 L17.4 15.5 C14.4 12.5 9.6 12.5 6.6 15.5 Z",
    "M3.0 11.9 C8.0 6.9 16.0 6.9 21.0 11.9 L19.9 13.0 C15.5 8.6 8.5 8.6 4.1 13.0 Z",
}

local lastSSID: string? = nil
local lastRSSI: number? = nil
local lastProviderSample: string? = nil

local function wifiSignal(ctx: Context, data: WiFi?): (number?, boolean)
    if not data then
        return lastRSSI, true
    end
    if not data.power or not data.connected then
        lastSSID, lastRSSI = nil, nil
        return nil, false
    end
    if data.ssid and lastSSID and data.ssid ~= lastSSID then
        lastRSSI = nil
    end
    lastSSID = data.ssid or lastSSID
    local provider = ctx.instance and ctx.instance.provider
    local sample = provider and provider.status == "running" and provider.state.rssi
    local changed = type(sample) == "string" and sample ~= lastProviderSample
    if type(sample) == "string" then
        lastProviderSample = sample
    end
    local rssi = data.rssi
    if rssi and rssi < 0 then
        lastRSSI = rssi
        return rssi, false
    end
    if type(sample) == "string" and (changed or not lastRSSI) then
        local value, name = string.match(sample, "^(-%d+)\n(.*)$")
        if value and (not lastSSID or name == lastSSID) then
            lastRSSI = tonumber(value)
            if name ~= "" then
                lastSSID = name
            end
        end
    end
    return lastRSSI, true
end

local function wifiBar(ctx: Context): Element
    local data = ctx.data.wifi
    local connection = ctx.data.connection
    local kind = connection and connection.kind
    local interface = connection and connection.interface
    local rssi, cached = wifiSignal(ctx, data)
    local wifiConnected = if data then data.power and data.connected else kind == "wifi" or rssi ~= nil
    local size = 18 * look.scale(ctx)
    local glyph: Element
    local help: string
    if kind == "ethernet" or kind == "cellular" or kind == "other" then
        local label = if kind == "ethernet" then "Ethernet" elseif kind == "cellular" then "Cellular" else "Network"
        glyph = if kind == "ethernet"
            then ui.text({ text = "󰈀 ", font = "Maple Mono NF", size = 14 * look.scale(ctx), color = "foreground" })
            else look.barGlyph(
                ctx,
                { name = if kind == "cellular" then "cellularbars" else "network", size = size }
            )
        help = label .. ": Connected" .. (if interface then " · " .. interface else "")
    elseif kind == "none" or not wifiConnected then
        glyph = look.barGlyph(ctx, { name = "wifi.slash", size = size, color = "yellow" })
        help = if data and not data.power
            then "Wi-Fi: Off"
            elseif data and not data.connected then "Wi-Fi: Not connected"
            elseif kind == "none" then "Network: Not connected"
            else "Network status unavailable"
    else
        -- Negative dBm is a measurement; the bands are an estimate, not an
        -- Apple signal percentage. Missing/invalid data never means weak.
        local count = if not rssi or rssi >= 0
            then 0
            elseif rssi >= -67 then 4
            elseif rssi >= -73 then 3
            elseif rssi >= -80 then 2
            else 1
        local path: Props = { w = size, h = size }
        local function add(first: number, last: number, fill: string)
            if first <= last then
                path[#path + 1] = ui.path({
                    w = size,
                    h = size,
                    viewBox = { 0, 0, 24, 24 },
                    d = table.concat(bands, " ", first, last),
                    fill = fill,
                })
            end
        end
        add(count + 1, #bands, "foreground/0.25")
        add(1, count, "foreground")
        glyph = ui.stack(path)
        help = if rssi and count > 0
            then string.format(
                "%s · %d dBm%s",
                (data and data.ssid) or "Wi-Fi",
                rssi,
                if cached then " (last known)" else ""
            )
            else "Wi-Fi: Connected · Signal unavailable"
    end
    return look.bar(ctx, {
        key = "wifi",
        help = help,
        onClick = function()
            omniwm.invokeFlexCommand("Open Wi-Fi Menu")
        end,
        glyph,
    })
end

local function defaultOutput(data: Data): AudioOutput?
    for _, output in data.outputs or {} do
        if output.default then
            return output
        end
    end
    return nil
end

local function volumeHelp(ctx: Context, output: AudioOutput?): string
    local volume = ctx.data.volume
    local lines = { "Volume: " .. (if volume ~= nil then ctx.format.percent(volume / 100) else "Unavailable") }
    if ctx.data.muted then
        lines[1] ..= " (muted)"
    end
    local bluetooth = ctx.data.bluetooth
    if not output or output.transport ~= "bluetooth" or not bluetooth or not bluetooth.power then
        return lines[1]
    end

    -- Audio IDs are Core Audio object IDs, not Bluetooth addresses in 0.9.5.
    -- Use the name only if it identifies exactly one connected device.
    local match: BluetoothDevice? = nil
    for _, device in bluetooth.devices do
        if device.connected and device.name == output.name then
            if match then
                return lines[1]
            end
            match = device
        end
    end
    if match then
        local function add(label: string, level: number?)
            if level ~= nil then
                table.insert(lines, label .. ": " .. ctx.format.percent(level / 100))
            end
        end
        if match.left ~= nil or match.right ~= nil then
            add("Left", match.left)
            add("Right", match.right)
        else
            add("Battery", match.battery)
        end
        add("Case", match.case)
    end
    return table.concat(lines, "\n")
end

local function openSoundMenu()
    omniwm.invokeFlexCommand("Open Sound Menu")
end

local function render(ctx: Context): Element
    local m = audio.state(ctx)
    local output = defaultOutput(ctx.data)
    local scale = look.scale(ctx)
    local style = ctx.data.bar.style
    if not style then
        return ui.box({ w = 0, h = 0 })
    end
    local vertical = style.vertical
    -- OmniShell 0.9.5 has no named maroon role. Use Catppuccin Latte/Mocha maroon.
    local color = if m.muted or m.volume == 0
        then (if ctx.data.appearance == "light" then "#E64553" else "#EBA0AC")
        else nil
    local props: Props = {
        key = "volume",
        gap = if vertical then 1 else 5 * scale,
        -- OmniShell 0.9.5's standalone component wrapper only exports a bar view.
        onClick = openSoundMenu,
        onScroll = audio.scroll,
        help = volumeHelp(ctx, output),
        look.barGlyph(ctx, { name = m.symbol, size = 14 * scale, color = color }),
    }
    if m.volume then
        props[2] = look.text({
            text = if vertical then tostring(m.volume) else m.percent,
            size = (if vertical then 10 else 13) * scale,
            color = color,
        })
    end

    local volume = look.bar(ctx, props)
    local wifi = wifiBar(ctx)
    -- Separate the two hit targets without adding a full host slot gap.
    local gap = if vertical or wifi.w == 0 then 0 else 4 * scale
    local group: Props = { gap = gap, volume, wifi }
    return if vertical then ui.column(group) else ui.row(group)
end

return { views = { bar = render } }
