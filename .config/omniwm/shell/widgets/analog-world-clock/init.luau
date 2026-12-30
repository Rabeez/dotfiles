--!strict
--!nolint BuiltinGlobalWrite
local requireModule = require
local look = requireModule("../lib/look")
local worldMap = requireModule("./analog-world-clock/world-map")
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
type Reading = { location: Location, clock: Clock?, lat: number?, lon: number? }
type Resolved = {
    city: string,
    country: string,
    region: string,
    tz: string,
    cached: boolean?,
    lat: number?,
    lon: number?,
}

local function locationKey(city: string, country: string): string
    return city .. "\n" .. country
end

local function merge(resolved: { [string]: Resolved }, raw: string, onlyMissing: boolean)
    local ok, decoded = pcall(json.decode, raw)
    if not ok or type(decoded) ~= "table" then
        return
    end
    for _, row in ipairs(decoded :: { Resolved }) do
        if
            type(row) == "table"
            and type(row.city) == "string"
            and type(row.country) == "string"
            and type(row.tz) == "string"
            and type(row.region) == "string"
        then
            local key = locationKey(row.city, row.country)
            if not onlyMissing or not resolved[key] then
                resolved[key] = row
            end
        end
    end
end

local function knownLocations(ctx: Context): { [string]: Resolved }
    local resolved: { [string]: Resolved } = ctx.state.resolved or {}
    local cached = ctx.select("vars", "world-clock.cached")
    if type(cached) == "string" and cached ~= ctx.state.seed then
        ctx.state.seed = cached
        merge(resolved, cached, true)
    end
    ctx.state.resolved = resolved
    return resolved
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
    local resolved = knownLocations(ctx)
    -- Only rows explicitly confirmed by this refresh count as fresh. Keep the
    -- last known zone even if the resolver returned nothing for that location.
    for _, row in resolved do
        row.cached = true
    end
    if event.name == "locations-resolved" and event.value then
        merge(resolved, event.value, false)
    end
    ctx.state.resolved = resolved
    ctx.state.phase = "finished"
end

local function isRefreshing(ctx: Context): boolean
    return type(locations) == "table" and #locations > 0 and ctx.state.phase == "refreshing"
end

local function localPlace(ctx: Context, now: number): string?
    -- Reuse the weather widget's Core Location result; never guess from a shared time zone.
    local raw = ctx.select("vars", "local-weather.snapshot")
    if type(raw) ~= "string" then
        return nil
    end
    if raw ~= ctx.state.localPlaceRaw then
        ctx.state.localPlaceRaw = raw
        local ok, snapshot = pcall(json.decode, raw)
        ctx.state.localPlace = if ok and type(snapshot) == "table" then snapshot else nil
    end
    local place = ctx.state.localPlace
    if
        type(place) == "table"
        and type(place.place) == "string"
        and type(place.updatedAt) == "number"
        and math.abs(now - place.updatedAt) <= 3600
    then
        return string.lower(place.place)
    end
    return nil
end

local function readings(ctx: Context): ({ Reading }, { string }, { string }, { string })
    local clocks: { Reading } = {}
    local notices: { string } = {}
    local cachedCities: { string } = {}
    local missing: { string } = {}
    if type(locations) ~= "table" then
        return clocks, { "Could not read location manifest" }, cachedCities, missing
    end
    local resolved = knownLocations(ctx)
    -- Keep the times current without repeating the geocoding request.
    local now = os.time()
    local localOffset = ctx.format.offset(now) or 0
    local localDay = (now + localOffset) // DAY_SECONDS
    local place = localPlace(ctx, now)
    local foundLocal = false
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
        local reading: Reading = {
            location = fields,
            lat = if match then match.lat else nil,
            lon = if match then match.lon else nil,
        }
        table.insert(clocks, reading)
        local offset = if match then ctx.format.offset(now, match.tz) else nil
        if not match or not offset then
            table.insert(missing, city)
            continue
        end
        if match.cached == true then
            table.insert(cachedCities, city)
        end
        local time = os.date("!*t", math.floor(now + offset)) :: { hour: number, min: number }
        local isLocal = not foundLocal and place == string.lower(city .. ", " .. country)
        foundLocal = foundLocal or isLocal
        reading.clock = {
            city = city,
            region = match.region,
            country = country,
            hour = time.hour,
            min = time.min,
            offset = offset // 60,
            dayDelta = (now + offset) // DAY_SECONDS - localDay,
            isLocal = isLocal,
        }
    end
    return clocks, notices, cachedCities, missing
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

local function cityDot(color: Color, isLocal: boolean): Element
    return ui.box({
        w = 7,
        h = 7,
        radius = 3.5,
        fill = if isLocal then color else nil,
        border = color,
        borderWidth = 1.25,
    })
end

local function cityColor(clock: Clock?): Color
    return if clock and clock.isLocal then "accent" else "foreground"
end

local function locationRow(clock: Clock, color: Color): Element
    local label = if clock.region == ""
            or clock.region == clock.city
            or clock.region == clock.country
        then clock.city .. ", " .. clock.country
        else clock.city .. ", " .. clock.region .. ", " .. clock.country
    return ui.row({
        w = WIDTH,
        h = ROW_HEIGHT,
        pad = 8,
        radius = 7,
        gap = 6,
        fill = "surface",
        cityDot(color, clock.isLocal),
        ui.column({
            gap = 2,
            center = false,
            ui.text({
                text = label,
                size = 13,
                weight = "bold",
                color = color,
                maxWidth = WIDTH - 174,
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
    local clocks, notices, cachedCities, missing = readings(ctx)
    local refreshing = isRefreshing(ctx)
    local rows: { Element } = {}
    local markers: { { lat: number, lon: number, label: string, color: Color, isLocal: boolean } } = {}
    for _, reading in clocks do
        local label = reading.location.city .. ", " .. reading.location.country
        local lat, lon = reading.lat, reading.lon
        local color = cityColor(reading.clock)
        if type(lat) == "number" and type(lon) == "number" and math.abs(lat) <= 90 and math.abs(lon) <= 180 then
            table.insert(markers, {
                lat = lat,
                lon = lon,
                color = color,
                label = label,
                isLocal = reading.clock ~= nil and reading.clock.isLocal,
            })
        end
        if reading.clock then
            table.insert(rows, locationRow(reading.clock, color))
        else
            table.insert(
                rows,
                ui.row({
                    w = WIDTH,
                    h = ROW_HEIGHT,
                    pad = 8,
                    radius = 7,
                    gap = 6,
                    fill = "surface",
                    cityDot(color, false),
                    ui.column({
                        gap = 2,
                        center = false,
                        ui.text({ text = label, size = 13, weight = "bold", maxWidth = WIDTH - 28 }),
                        ui.text({
                            text = if refreshing then "Looking up time zone…" else "Time zone unavailable",
                            size = 10,
                            color = "secondaryForeground",
                        }),
                    }),
                    ui.box({ grow = 1 }),
                })
            )
        end
    end
    for _, notice in notices do
        table.insert(rows, ui.text({ text = notice, size = 12, color = "yellow", maxWidth = WIDTH }))
    end
    local configured = type(locations) == "table" and #locations > 0
    if #rows == 0 then
        table.insert(rows, ui.text({ text = "No locations configured", size = 12, maxWidth = WIDTH }))
    end
    local status = "Edit the manifest to change which clocks appear."
    local warning = false
    local detail: string? = nil
    if refreshing then
        status = "Looking up locations…"
    elseif configured and ctx.state.phase == "finished" then
        if #cachedCities + #missing + #notices > 0 then
            warning = true
            status = string.format(
                "Refresh incomplete · %d cached, %d unavailable · Click to retry",
                #cachedCities,
                #missing + #notices
            )
            local failed = table.clone(cachedCities)
            for _, city in missing do
                table.insert(failed, city)
            end
            if #failed > 0 then
                detail = "Could not refresh: " .. table.concat(failed, ", ")
            end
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
        worldMap.render(markers),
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
