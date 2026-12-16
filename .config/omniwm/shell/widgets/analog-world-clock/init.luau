--!strict
--!nolint BuiltinGlobalWrite
local requireModule = require
local look = requireModule("../lib/look")
local locations = json.decode(requireModule("./analog-world-clock/locations"))

interval = 30

local FACE = 102
local MID = FACE / 2
local CELL = 142
local GAP = 10
local COLUMNS = 3
local MANIFEST_PATH = "~/dotfiles/.config/omniwm/shell/widgets/analog-world-clock/locations.luau"

type Clock = {
    city: string,
    region: string,
    country: string,
    hour: number,
    min: number,
    offset: number,
    isLocal: boolean,
}

local function offsetLabel(minutes: number): string
    local magnitude = math.abs(minutes)
    return string.format("%s%02d:%02d", if minutes < 0 then "-" else "+", magnitude // 60, magnitude % 60)
end

type Location = { city: string, country: string }
type Resolved = { city: string, country: string, region: string, tz: string }

local function locationKey(city: string, country: string): string
    return city .. "\n" .. country
end

function trigger(ctx: Context, event: TriggerEvent)
    if event.name == "locations-resolved" and event.value then
        local decoded = json.decode(event.value)
        if type(decoded) == "table" then
            local resolved: { [string]: Resolved } = ctx.state.resolved or {}
            for _, row in ipairs(decoded :: { Resolved }) do
                resolved[locationKey(row.city, row.country)] = row
            end
            ctx.state.resolved = resolved
            ctx.state.lookupFinished = true
        end
    elseif event.name == "locations-failed" then
        ctx.state.lookupFinished = true
    end
end

local function readings(ctx: Context): ({ Clock }, { string })
    local clocks: { Clock } = {}
    local notices: { string } = {}
    if type(locations) ~= "table" then
        return clocks, { "Could not read location manifest" }
    end
    local resolved: { [string]: Resolved } = ctx.state.resolved or {}
    if #locations > 0 and not ctx.state.lookupFinished then
        return clocks, { "Looking up locations…" }
    end
    -- Keep the hands current without repeating the geocoding request.
    local now = os.time()
    -- ICU's V template gives a short zone ID shared by aliases, not a UTC offset.
    local localZone = ctx.format.date(now, "V")
    local hasLocalZone = localZone ~= nil and localZone ~= "unk"
    for _, entry in ipairs(locations) do
        if type(entry) ~= "table" then
            table.insert(notices, "Invalid location entry")
            continue
        end
        local fields = entry :: Location
        local city, country = fields.city, fields.country
        if type(city) ~= "string" or type(country) ~= "string" or city == "" or country == "" then
            table.insert(notices, "Invalid location entry")
            continue
        end
        local match = resolved[locationKey(city, country)]
        local offset = if match then ctx.format.offset(now, match.tz) else nil
        if not match or not offset then
            table.insert(notices, "Time zone unavailable: " .. city)
            continue
        end
        local time = os.date("!*t", math.floor(now + offset)) :: { hour: number, min: number }
        table.insert(clocks, {
            city = city,
            region = match.region,
            country = country,
            hour = time.hour,
            min = time.min,
            offset = offset // 60,
            isLocal = hasLocalZone and ctx.format.date(now, "V", match.tz) == localZone,
        })
    end
    table.sort(clocks, function(a: Clock, b: Clock)
        if a.offset ~= b.offset then
            return a.offset < b.offset
        end
        return a.city .. a.region .. a.country < b.city .. b.region .. b.country
    end)
    return clocks, notices
end

local function segment(angle: number, outer: number, inner: number, width: number): string
    local x, y = math.sin(angle), -math.cos(angle)
    local dx, dy = -y * width / 2, x * width / 2
    return string.format(
        "M %.2f %.2f L %.2f %.2f L %.2f %.2f L %.2f %.2f Z",
        MID + x * inner + dx,
        MID + y * inner + dy,
        MID + x * outer + dx,
        MID + y * outer + dy,
        MID + x * outer - dx,
        MID + y * outer - dy,
        MID + x * inner - dx,
        MID + y * inner - dy
    )
end

local ticks = {}
for tick = 0, 11 do
    local major = tick % 3 == 0
    ticks[#ticks + 1] = segment(tick * math.pi / 6, 43, if major then 37 else 40, if major then 2 else 1)
end
local TICKS = table.concat(ticks, " ")

local function path(d: string, fill: Color): Element
    return ui.path({ w = FACE, h = FACE, viewBox = { 0, 0, FACE, FACE }, d = d, fill = fill })
end

local function tile(clock: Clock): Element
    local hour = (clock.hour % 12 + clock.min / 60) * math.pi / 6
    local minute = clock.min * math.pi / 30
    local label = if clock.region == "" then clock.city else clock.city .. ", " .. clock.region
    -- The Catppuccin shell accent is Lavender in both schemes. Both shades need dark ink.
    local face = if clock.isLocal then "accent" else "surface"
    local ink = if clock.isLocal then "#11111B" else "foreground"
    local detail = "#313244"
    return ui.column({
        w = CELL,
        h = 153,
        gap = 4,
        ui.stack({
            w = FACE,
            h = FACE,
            ui.box({
                w = FACE,
                h = FACE,
                radius = MID,
                fill = face,
                border = if clock.isLocal then detail else "border",
                borderWidth = 1,
            }),
            path(TICKS, if clock.isLocal then detail else "secondaryForeground"),
            path(segment(hour, 27, -2, 3), ink),
            path(segment(minute, 35, -3, 2), if clock.isLocal then detail else "blue"),
            ui.box({ w = 5, h = 5, radius = 2.5, fill = ink }),
            ui.text({
                text = offsetLabel(clock.offset),
                size = 9,
                dy = 22,
                color = ink,
                fill = face,
                pad = 2,
                radius = 3,
            }),
        }),
        ui.text({ text = label, size = 11, weight = "semibold", maxWidth = CELL }),
        ui.text({ text = clock.country, size = 10, color = "secondaryForeground", maxWidth = CELL }),
    })
end

function render(ctx: Context): Element
    return look.bar(ctx, {
        onClick = function()
            omniwm.run("shell toggle analog-world-clock")
            if type(locations) == "table" and #locations > 0 then
                omniwm.invokeFlexCommand("Resolve World Clock Locations")
            end
        end,
        hover = look.hover,
        help = "World Clock",
        ui.text({ text = "󱡼 ", font = "Maple Mono NF", size = 13, dx = 3 }),
    })
end

local function manifestFooter(width: number): Element
    local size = 9
    return ui.row({
        w = width,
        gap = 0,
        ui.column({
            gap = 3,
            center = false,
            ui.text({
                text = "Edit the manifest to change which clocks appear.",
                size = 10,
                color = "secondaryForeground",
            }),
            ui.column({
                gap = 1,
                center = false,
                hover = look.hover,
                onClick = function()
                    omniwm.invokeFlexCommand("Edit World Clock Locations")
                end,
                ui.text({ text = MANIFEST_PATH, font = "Maple Mono NF", size = size, color = "secondaryForeground" }),
                -- OmniShell 0.9.5 has no text underline property. Match the monospaced run with a rule.
                ui.box({ w = #MANIFEST_PATH * size * 0.6, h = 1, fill = "secondaryForeground/0.65" }),
            }),
        }),
        ui.box({ grow = 1 }),
        ui.row({
            pad = 4,
            radius = 4,
            hover = look.hover,
            help = "Refresh clocks from the manifest",
            onClick = function()
                omniwm.invokeFlexCommand("Resolve World Clock Locations")
            end,
            ui.symbol({ name = "arrow.clockwise", w = 12, h = 12, color = "secondaryForeground" }),
        }),
    })
end

function popout(ctx: Context): Element
    local clocks, notices = readings(ctx)
    local width = COLUMNS * (CELL + GAP) - GAP
    local rows: { Element } = {}
    for i = 1, #clocks, COLUMNS do
        local cards: { Element } = {}
        for j = i, i + COLUMNS - 1 do
            table.insert(cards, if clocks[j] then tile(clocks[j]) else ui.box({ w = CELL, h = 153 }))
        end
        table.insert(rows, ui.row({ gap = GAP, table.unpack(cards) }))
    end
    for _, notice in notices do
        table.insert(rows, ui.text({ text = notice, size = 12, color = "yellow", maxWidth = width }))
    end
    if #rows == 0 then
        table.insert(rows, ui.text({ text = "No locations configured", size = 12, maxWidth = width }))
    end
    local scroll = #rows > 3
    return look.panel(ctx, {
        w = width + 28,
        ui.text({ text = "World Clock", size = 16, weight = "semibold" }),
        ui.column({
            w = width,
            h = if scroll then 463 else nil,
            gap = GAP,
            center = false,
            scroll = scroll,
            table.unpack(rows),
        }),
        manifestFooter(width),
    })
end
