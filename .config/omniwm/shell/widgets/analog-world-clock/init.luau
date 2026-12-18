--!strict
--!nolint BuiltinGlobalWrite
local requireModule = require
local look = requireModule("../lib/look")
local locations = json.decode(requireModule("./analog-world-clock/locations"))

interval = 30

local WIDTH = 430
local ROW_HEIGHT = 44
local ROW_GAP = 4
local VISIBLE_ROWS = 8
local DAY_SECONDS = 86400
local MANIFEST_PATH = "~/dotfiles/.config/omniwm/shell/widgets/analog-world-clock/locations.luau"

type Clock = {
    city: string,
    region: string,
    country: string,
    hour: number,
    min: number,
    offset: number,
    dayDelta: number,
    isLocal: boolean,
}

local function offsetLabel(minutes: number): string
    local magnitude = math.abs(minutes)
    return string.format("%s%02d:%02d", if minutes < 0 then "-" else "+", magnitude // 60, magnitude % 60)
end

type Location = { city: string, country: string }
type Resolved = { city: string, country: string, region: string, tz: string, cached: boolean? }

local function locationKey(city: string, country: string): string
    return city .. "\n" .. country
end

function trigger(ctx: Context, event: TriggerEvent)
    if event.name == "locations-loading" then
        -- Keep calculating from the last known zones while the new lookup runs.
        ctx.state.phase = "refreshing"
        return
    end
    if event.name ~= "locations-resolved" and event.name ~= "locations-failed" then
        return
    end
    local resolved: { [string]: Resolved } = ctx.state.resolved or {}
    -- Only rows explicitly confirmed by this refresh count as fresh. Keep the
    -- last known zone even if the resolver returned nothing for that location.
    for _, row in resolved do
        row.cached = true
    end
    if event.name == "locations-resolved" and event.value then
        local ok, decoded = pcall(json.decode, event.value)
        if ok and type(decoded) == "table" then
            for _, row in ipairs(decoded :: { Resolved }) do
                if
                    type(row) == "table"
                    and type(row.city) == "string"
                    and type(row.country) == "string"
                    and type(row.tz) == "string"
                    and type(row.region) == "string"
                then
                    resolved[locationKey(row.city, row.country)] = row
                end
            end
        end
    end
    ctx.state.resolved = resolved
    ctx.state.phase = "finished"
end

local function isRefreshing(ctx: Context): boolean
    return type(locations) == "table" and #locations > 0 and ctx.state.phase == "refreshing"
end

local function readings(ctx: Context): ({ Clock }, { string }, { string })
    local clocks: { Clock } = {}
    local notices: { string } = {}
    local cachedCities: { string } = {}
    if type(locations) ~= "table" then
        return clocks, { "Could not read location manifest" }, cachedCities
    end
    local resolved: { [string]: Resolved } = ctx.state.resolved or {}
    local refreshing = isRefreshing(ctx)
    -- Keep the times current without repeating the geocoding request.
    local now = os.time()
    local localOffset = ctx.format.offset(now) or 0
    local localDay = (now + localOffset) // DAY_SECONDS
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
            if not refreshing and ctx.state.phase == "finished" then
                table.insert(notices, "Time zone unavailable: " .. city)
            end
            continue
        end
        if match.cached == true then
            table.insert(cachedCities, city)
        end
        local time = os.date("!*t", math.floor(now + offset)) :: { hour: number, min: number }
        table.insert(clocks, {
            city = city,
            region = match.region,
            country = country,
            hour = time.hour,
            min = time.min,
            offset = offset // 60,
            dayDelta = (now + offset) // DAY_SECONDS - localDay,
            isLocal = hasLocalZone and ctx.format.date(now, "V", match.tz) == localZone,
        })
    end
    return clocks, notices, cachedCities
end

-- Draw a compact seven-segment face so the digital clock needs no installed font.
-- Segment names run clockwise from the top; g is the middle crossbar.
local segments: { [string]: string } = {
    a = "M 3 0 H 13 L 15 2 L 13 4 H 3 L 1 2 Z",
    b = "M 16 3 V 13 L 14 15 L 12 13 V 6 Z",
    c = "M 16 17 V 27 L 12 24 V 17 L 14 15 Z",
    d = "M 3 26 H 13 L 15 28 L 13 30 H 3 L 1 28 Z",
    e = "M 0 17 L 2 15 L 4 17 V 24 L 0 27 Z",
    f = "M 0 3 L 4 6 V 13 L 2 15 L 0 13 Z",
    g = "M 5 13 H 11 L 13 15 L 11 17 H 5 L 3 15 Z",
}
local digitSegments = { "abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg" }
local digitPaths: { [string]: string } = {}
for i, names in ipairs(digitSegments) do
    local parts: { string } = {}
    for name in string.gmatch(names, ".") do
        table.insert(parts, segments[name])
    end
    digitPaths[tostring(i - 1)] = table.concat(parts, " ")
end

local function digitalTime(clock: Clock, ink: Color, detail: Color): Element
    local hour = (clock.hour + 11) % 12 + 1
    local digits = string.format("%d%02d", hour, clock.min)
    local colonAt = #digits - 2
    local children: { Element } = {}
    for i = 1, #digits do
        local digit = string.sub(digits, i, i)
        table.insert(
            children,
            ui.path({ w = 16, h = 30, viewBox = { 0, 0, 16, 30 }, d = digitPaths[digit], fill = ink })
        )
        if i == colonAt then
            table.insert(
                children,
                ui.path({
                    w = 4,
                    h = 30,
                    viewBox = { 0, 0, 4, 30 },
                    d = "M 0 7 H 4 V 11 H 0 Z M 0 19 H 4 V 23 H 0 Z",
                    fill = ink,
                })
            )
        end
    end
    local time = string.format("%d:%02d %s", hour, clock.min, if clock.hour < 12 then "AM" else "PM")
    return ui.row({
        h = 30,
        gap = 6,
        help = time,
        if clock.dayDelta == 0
            then ui.box({ w = 0, h = 0 })
            else ui.stack({
                w = 20,
                h = 30,
                ui.text({
                    text = string.format("%+d", clock.dayDelta),
                    size = 11,
                    align = "bottomTrailing",
                    weight = "semibold",
                    color = detail,
                    help = if clock.dayDelta < 0 then "Earlier local date" else "Later local date",
                }),
            }),
        ui.row({ gap = 3, table.unpack(children) }),
        ui.stack({
            h = 30,
            ui.text({
                text = if clock.hour < 12 then "AM" else "PM",
                size = 10,
                align = "bottomLeading",
                weight = "semibold",
                color = detail,
            }),
        }),
    })
end

local function locationRow(clock: Clock): Element
    local label = if clock.region == ""
            or clock.region == clock.city
            or clock.region == clock.country
        then clock.city .. ", " .. clock.country
        else clock.city .. ", " .. clock.region .. ", " .. clock.country
    local nameColor = if clock.isLocal then "accent" else "foreground"
    return ui.row({
        w = WIDTH,
        h = ROW_HEIGHT,
        pad = 8,
        radius = 7,
        gap = 0,
        fill = "surface",
        ui.column({
            gap = 2,
            center = false,
            ui.text({
                text = label,
                size = 13,
                weight = "bold",
                color = nameColor,
                maxWidth = WIDTH - 153,
                help = label,
            }),
            ui.text({ text = "UTC" .. offsetLabel(clock.offset), size = 10, color = "secondaryForeground" }),
        }),
        ui.box({ grow = 1 }),
        digitalTime(clock, "foreground", "secondaryForeground"),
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

local function manifestFooter(width: number, status: string, warning: boolean, detail: string?): Element
    local size = 9
    return ui.row({
        w = width,
        gap = 0,
        ui.column({
            gap = 3,
            center = false,
            ui.text({
                text = status,
                size = 10,
                color = if warning then "yellow" else "secondaryForeground",
                help = detail,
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
    local clocks, notices, cachedCities = readings(ctx)
    local rows: { Element } = {}
    for _, clock in clocks do
        table.insert(rows, locationRow(clock))
    end
    for _, notice in notices do
        table.insert(rows, ui.text({ text = notice, size = 12, color = "yellow", maxWidth = WIDTH }))
    end
    local refreshing = isRefreshing(ctx)
    local configured = type(locations) == "table" and #locations > 0
    if #rows == 0 and not refreshing and not configured then
        table.insert(rows, ui.text({ text = "No locations configured", size = 12, maxWidth = WIDTH }))
    end
    local status = "Edit the manifest to change which clocks appear."
    local warning = false
    local detail: string? = nil
    if refreshing then
        status = "Looking up locations…"
    elseif configured and ctx.state.phase == "finished" then
        if #cachedCities > 0 then
            warning = true
            status = if #cachedCities == 1
                then "Using cached time zone: " .. cachedCities[1]
                else string.format("Using cached time zones (%d)", #cachedCities)
            detail = "Could not refresh: " .. table.concat(cachedCities, ", ")
        elseif #notices > 0 then
            warning = true
            status = if #clocks > 0 then "Some locations could not be refreshed" else "Could not refresh locations"
        else
            status = "Time zones up to date"
        end
    elseif configured then
        status = "Refresh to look up locations"
    end
    local scroll = #rows > VISIBLE_ROWS
    return look.panel(ctx, {
        w = WIDTH + 28,
        ui.text({ text = "World Clock", size = 16, weight = "semibold" }),
        ui.column({
            w = WIDTH,
            h = if scroll then VISIBLE_ROWS * (ROW_HEIGHT + ROW_GAP) - ROW_GAP else nil,
            gap = ROW_GAP,
            center = false,
            scroll = scroll,
            table.unpack(rows),
        }),
        manifestFooter(WIDTH, status, warning, detail),
    })
end
