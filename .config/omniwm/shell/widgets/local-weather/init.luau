--!strict
local requireModule = require
local look = requireModule("../lib/look")
local art = requireModule("./local-weather/weather-art")

local WIDTH = art.width
local INNER = WIDTH - 24
local MUTED = "secondaryForeground"
local ORANGE = "orange"
local REFRESH = "Refresh Local Weather"

type Hour = { label: string, temp: number, code: number, day: boolean, rain: number? }
type Day = { label: string, high: number, low: number, code: number }
type Alert = { label: string, when: string }
type Snapshot = {
    place: string,
    zone: string,
    updatedAt: number,
    temp: number,
    feels: number,
    humidity: number,
    wind: number,
    code: number,
    day: boolean,
    rainChance: number?,
    hours: { Hour },
    days: { Day },
    alerts: { Alert },
    sunrise: string?,
    sunset: string?,
    moon: number,
    moonCycle: number?,
    dayMinutes: number?,
    sunProgress: number?,
}
type Condition = { label: string, symbol: string, color: Color, night: string? }

local DRIZZLE: Condition = { label = "Drizzle", symbol = "cloud.drizzle.fill", color = "blue" }
local RAIN: Condition = { label = "Rain", symbol = "cloud.rain.fill", color = "blue" }
local HEAVY_RAIN: Condition = { label = "Heavy rain", symbol = "cloud.heavyrain.fill", color = "blue" }
local SLEET: Condition = { label = "Freezing precipitation", symbol = "cloud.sleet.fill", color = "teal" }
local SNOW: Condition = { label = "Snow", symbol = "cloud.snow.fill", color = "teal" }
local FOG: Condition = { label = "Fog", symbol = "cloud.fog.fill", color = MUTED }
local THUNDER: Condition = { label = "Thunderstorms", symbol = "cloud.bolt.rain.fill", color = ORANGE }
local UNKNOWN: Condition = { label = "Conditions unavailable", symbol = "cloud", color = MUTED }
local CONDITIONS: { [number]: Condition } = {
    [0] = { label = "Clear", symbol = "sun.max.fill", night = "moon.stars.fill", color = "yellow" },
    [1] = { label = "Mainly clear", symbol = "sun.max.fill", night = "moon.stars.fill", color = "yellow" },
    [2] = { label = "Partly cloudy", symbol = "cloud.sun.fill", night = "cloud.moon.fill", color = "yellow" },
    [3] = { label = "Overcast", symbol = "cloud.fill", color = MUTED },
    [45] = FOG,
    [48] = FOG,
    [51] = DRIZZLE,
    [53] = DRIZZLE,
    [55] = DRIZZLE,
    [56] = SLEET,
    [57] = SLEET,
    [61] = RAIN,
    [63] = RAIN,
    [65] = HEAVY_RAIN,
    [66] = SLEET,
    [67] = SLEET,
    [71] = SNOW,
    [73] = SNOW,
    [75] = SNOW,
    [77] = SNOW,
    [80] = RAIN,
    [81] = RAIN,
    [82] = HEAVY_RAIN,
    [85] = SNOW,
    [86] = SNOW,
    [95] = THUNDER,
    [96] = THUNDER,
    [99] = THUNDER,
}
local MOON = {
    { "New moon", "moonphase.new.moon" },
    { "Waxing crescent", "moonphase.waxing.crescent" },
    { "First quarter", "moonphase.first.quarter" },
    { "Waxing gibbous", "moonphase.waxing.gibbous" },
    { "Full moon", "moonphase.full.moon" },
    { "Waning gibbous", "moonphase.waning.gibbous" },
    { "Last quarter", "moonphase.last.quarter" },
    { "Waning crescent", "moonphase.waning.crescent" },
}

local function snapshot(ctx: Context): Snapshot?
    local raw = ctx.select("vars", "local-weather.snapshot")
    if type(raw) == "string" and raw ~= ctx.state.raw then
        ctx.state.raw = raw
        local ok, parsed = pcall(json.decode, raw)
        if ok and type(parsed) == "table" and type(parsed.alerts) == "table" and type(parsed.days) == "table" then
            ctx.state.snapshot = parsed
        end
    end
    return ctx.state.snapshot :: Snapshot?
end

local function degrees(value: number?): string
    return if type(value) == "number" then tostring(math.round(value)) .. "°" else "—"
end

local function percent(value: number?): string
    return if type(value) == "number" then tostring(math.round(value)) .. "%" else "—"
end

local function refresh()
    omniwm.invokeFlexCommand(REFRESH)
end

local function icon(code: number?, day: boolean?, size: number, tint: Color?): Element
    local c = if code then CONDITIONS[code] or UNKNOWN else UNKNOWN
    local night = if day == false then c.night else nil
    return ui.symbol({
        name = night or c.symbol,
        w = size,
        h = size,
        color = tint or (if night then "purple" else c.color),
    })
end

type IconReading = { temp: number, code: number, day: boolean, updatedAt: number }

local function iconReading(ctx: Context, full: Snapshot?): IconReading?
    local raw = ctx.select("vars", "local-weather.icon")
    if type(raw) == "string" and raw ~= ctx.state.iconRaw then
        ctx.state.iconRaw = raw
        local ok, value = pcall(json.decode, raw)
        if
            ok
            and type(value) == "table"
            and type(value.temp) == "number"
            and type(value.code) == "number"
            and type(value.day) == "boolean"
            and type(value.updatedAt) == "number"
        then
            ctx.state.iconReading = value
        end
    end
    local reading = ctx.state.iconReading :: IconReading?
    if reading and (not full or reading.updatedAt > full.updatedAt) then
        return reading
    end
    return full :: IconReading?
end

function render(ctx: Context): Element
    local data = snapshot(ctx)
    local reading = iconReading(ctx, data)
    local phase = ctx.select("vars", "local-weather.phase")
    local hasAlert = data ~= nil and #data.alerts > 0
    local lines = { if data then "Weather · " .. data.place else "Weather" }
    if data then
        table.insert(lines, (CONDITIONS[data.code] or UNKNOWN).label .. " · " .. degrees(data.temp) .. "C (forecast)")
        table.insert(lines, "Feels " .. degrees(data.feels) .. "C · Humidity " .. percent(data.humidity))
        table.insert(lines, "Wind " .. math.round(data.wind) .. " km/h · Next-hour rain " .. percent(data.rainChance))
        for _, alert in data.alerts do
            table.insert(lines, alert.when .. " · " .. alert.label)
        end
    end
    if phase == "loading" then
        table.insert(lines, "Refreshing…")
    elseif phase == "failed" then
        table.insert(
            lines,
            if data then "Refresh failed · Showing last forecast" else "Refresh failed · Click to retry"
        )
    elseif not data then
        table.insert(lines, "Waiting for first forecast")
    end
    table.insert(lines, "Open-Meteo · Click for forecast")
    local scale = look.scale(ctx)
    local color = if hasAlert then ORANGE else "foreground"
    return look.bar(ctx, {
        gap = 4,
        hover = look.hover,
        help = table.concat(lines, "\n"),
        onClick = function()
            refresh()
            omniwm.run("shell toggle local-weather")
        end,
        icon(if reading then reading.code else nil, if reading then reading.day else nil, 14 * scale, color),
        ui.text({ text = if reading then degrees(reading.temp) .. "C" else "—", size = 13 * scale, color = color }),
        if phase == "loading" or phase == "failed"
            then ui.symbol({
                name = if phase == "loading" then "arrow.clockwise" else "exclamationmark.circle",
                w = 10 * scale,
                h = 10 * scale,
                color = "yellow",
            })
            else ui.box({ w = 0, h = 0 }),
    })
end

local function note(text: string, color: Color?, width: number?): Element
    return look.text({ text = text, size = 10, color = color or MUTED, maxWidth = width or INNER, lines = 2 })
end

local function heading(text: string, color: Color?): Element
    return look.text({ text = text, size = 12, weight = "semibold", color = color })
end

local FACT_WIDTH = 166

local function fact(symbol: string, label: string, value: string, ink: Color?, muted: Color): Element
    return ui.row({
        w = FACT_WIDTH,
        gap = 6,
        ui.symbol({ name = symbol, w = 12, h = 12, color = muted }),
        look.text({ text = label, size = 10, grow = 1, color = muted }),
        look.text({ text = value, size = 11, weight = "semibold", color = ink }),
    })
end

local function current(data: Snapshot?): Element
    local ink = if data then "#F7FAFF" else nil
    local muted = if data then "#DAE7F8" else MUTED
    local summary = ui.row({
        w = INNER,
        gap = 24,
        ui.column({
            w = FACT_WIDTH,
            gap = 7,
            center = false,
            heading("Current conditions", ink),
            fact("thermometer.medium", "Feels like", if data then degrees(data.feels) else "—", ink, muted),
            fact("humidity", "Humidity", if data then percent(data.humidity) else "—", ink, muted),
            fact("wind", "Wind", if data then math.round(data.wind) .. " km/h" else "—", ink, muted),
            fact("umbrella", "Next-hour rain", if data then percent(data.rainChance) else "—", ink, muted),
        }),
        ui.column({
            w = INNER - FACT_WIDTH - 25,
            gap = 3,
            icon(
                if data then data.code else nil,
                if data then data.day else nil,
                39,
                if data then art.light(data.code, data.day) else nil
            ),
            look.text({
                text = if data then degrees(data.temp) .. "C" else "—",
                size = 25,
                weight = "bold",
                color = ink,
            }),
            heading(if data then (CONDITIONS[data.code] or UNKNOWN).label else UNKNOWN.label, ink),
        }),
    })
    local props: Props = {
        w = WIDTH,
        gap = 8,
        center = false,
        if data then art.sky(data.code, data.day, summary) else look.group({ w = WIDTH, summary }),
    }
    if data and #data.alerts > 0 then
        local alerts: Props = {
            w = WIDTH,
            gap = 4,
            center = false,
            note("Forecast advisories", ORANGE),
        }
        for _, alert in data.alerts do
            table.insert(
                alerts,
                ui.row({
                    w = INNER,
                    gap = 6,
                    pad = 5,
                    radius = 5,
                    fill = "orange/0.12",
                    ui.symbol({ name = "exclamationmark.triangle.fill", w = 12, h = 12, color = ORANGE }),
                    look.text({
                        text = alert.label,
                        size = 11,
                        weight = "semibold",
                        color = ORANGE,
                        grow = 1,
                        lines = 1,
                    }),
                    look.text({ text = alert.when, size = 10, color = ORANGE, lines = 1 }),
                })
            )
        end
        local advisoryCard: Element = look.group(alerts)
        table.insert(props, advisoryCard)
    end
    return ui.column(props)
end

local function hourly(data: Snapshot?): Element
    local row: Props = { w = INNER, gap = 0 }
    if data then
        for _, hour in data.hours do
            local c = CONDITIONS[hour.code] or UNKNOWN
            table.insert(
                row,
                ui.column({
                    w = INNER / 6,
                    gap = 4,
                    help = c.label .. " · Rain chance " .. percent(hour.rain),
                    note(hour.label),
                    icon(hour.code, hour.day, 18),
                    look.text({ text = degrees(hour.temp), size = 12, weight = "semibold" }),
                    note(percent(hour.rain), if type(hour.rain) == "number" and hour.rain >= 30 then "blue" else MUTED),
                })
            )
        end
    end
    return look.group({
        w = WIDTH,
        gap = 7,
        center = false,
        heading("Next 6 hours"),
        if #row > 0 then ui.row(row) else note("Hourly forecast not available yet"),
    })
end

local function weekly(data: Snapshot?): Element
    local row: Props = { w = INNER, gap = 0 }
    if data then
        for _, day in data.days do
            local c = CONDITIONS[day.code] or UNKNOWN
            table.insert(
                row,
                ui.column({
                    w = INNER / 7,
                    gap = 4,
                    help = c.label .. " · High " .. degrees(day.high) .. " · Low " .. degrees(day.low),
                    note(day.label),
                    icon(day.code, true, 17),
                    ui.row({
                        gap = 3,
                        look.text({ text = degrees(day.high), size = 11, weight = "semibold" }),
                        note(degrees(day.low)),
                    }),
                })
            )
        end
    end
    return look.group({
        w = WIDTH,
        gap = 7,
        center = false,
        heading("7-day forecast"),
        if #row > 0 then ui.row(row) else note("Weekly forecast not available yet"),
    })
end

local SKY_WIDTH = (WIDTH - 8) / 2
local GRAPH_W = SKY_WIDTH - 24
local GRAPH_H = 51

local function sunGraph(progress: number?): Element
    local arc = "M8 43 Q80 -24 152 43"
    local function path(d: string, stroke: Color): Element
        return ui.path({
            w = GRAPH_W,
            h = GRAPH_H,
            viewBox = { 0, 0, 160, 51 },
            d = d,
            border = stroke,
            borderWidth = 1.4,
        })
    end
    local props: Props = {
        w = GRAPH_W,
        h = GRAPH_H,
        path("M8 43 H152", "foreground/0.18"),
        path(arc, if type(progress) == "number" then "yellow/0.50" else "foreground/0.20"),
    }
    if type(progress) == "number" and progress >= 0 and progress <= 1 then
        local x = 8 + 144 * progress
        local y = 43 - 134 * progress * (1 - progress)
        local d = string.format("M%.2f %.2f a4.5 4.5 0 1 0 9 0 a4.5 4.5 0 1 0 -9 0", x - 4.5, y)
        table.insert(props, ui.path({ w = GRAPH_W, h = GRAPH_H, viewBox = { 0, 0, 160, 51 }, d = d, fill = "yellow" }))
    end
    return ui.stack(props)
end

local function sky(data: Snapshot?): Element
    local moon = if data then MOON[data.moon + 1] else nil
    local minutes = if data then data.dayMinutes else nil
    local progress = if data then data.sunProgress else nil
    local cycle = if data then data.moonCycle else nil
    local dayLength = if type(minutes) == "number"
        then string.format("%dh %02dm daylight", minutes // 60, minutes % 60)
        else "Daylight duration unavailable"
    local illumination = if type(cycle) == "number" then math.round(50 * (1 - math.cos(2 * math.pi * cycle))) else nil
    local sunrise = if data and type(data.sunrise) == "string" then data.sunrise else "—"
    local sunset = if data and type(data.sunset) == "string" then data.sunset else "—"
    local function card(title: string, body: Element): Element
        return look.group({ w = SKY_WIDTH, gap = 3, center = false, heading(title), body })
    end
    return ui.row({
        w = WIDTH,
        gap = 8,
        card(
            "Sun · Today",
            ui.column({
                w = GRAPH_W,
                h = 101,
                gap = 3,
                sunGraph(progress),
                ui.row({
                    w = GRAPH_W,
                    gap = 4,
                    ui.column({
                        grow = 1,
                        gap = 1,
                        center = false,
                        note("Sunrise"),
                        look.text({ text = sunrise, size = 11 }),
                    }),
                    ui.column({ gap = 1, note("Sunset"), look.text({ text = sunset, size = 11 }) }),
                }),
                note(dayLength),
            })
        ),
        card(
            "Moon · Today",
            ui.row({
                w = GRAPH_W,
                h = 101,
                gap = 10,
                ui.column({
                    grow = 1,
                    gap = 3,
                    center = false,
                    look.text({ text = if moon then moon[1] else "Unavailable", size = 11, weight = "semibold" }),
                    look.text({
                        text = if illumination then illumination .. "% lit" else "—",
                        size = 18,
                        weight = "bold",
                        color = "purple",
                    }),
                    note("Estimated illumination"),
                }),
                art.moon(cycle),
            })
        ),
    })
end

function popout(ctx: Context): Element
    local data = snapshot(ctx)
    local phase = ctx.select("vars", "local-weather.phase")
    local timestamp = if data then ctx.format.date(data.updatedAt, "MMM d h:mm a") else nil
    local status = if phase == "loading"
        then "Refreshing…"
        elseif phase == "failed" then "Refresh failed · Click ↻ to retry"
        elseif phase == "cache-failed" then "Updated · Could not save local cache"
        elseif timestamp then "Updated " .. timestamp
        else "Waiting for first forecast…"
    local source = if data
            and timestamp
            and (phase == "loading" or phase == "failed")
        then "Open-Meteo · Last forecast " .. timestamp
        else "Weather by Open-Meteo.com"
    return look.panel(ctx, {
        w = WIDTH + 24,
        pad = 12,
        gap = 8,
        scroll = true,
        ui.row({
            w = WIDTH,
            gap = 9,
            ui.stack({
                w = 36,
                h = 36,
                radius = 9,
                fill = "blue/0.13",
                ui.symbol({ name = "cloud.sun.fill", w = 22, h = 22, color = "blue" }),
            }),
            ui.column({
                grow = 1,
                gap = 1,
                center = false,
                look.text({ text = "Local Weather", size = 16, weight = "bold" }),
                note(if data then data.place .. " · " .. data.zone else "Current location"),
            }),
            if data and #data.alerts > 0
                then ui.row({ pad = 5, radius = 5, fill = "orange/0.12", note("Advisory", ORANGE) })
                else ui.box({ w = 0, h = 0 }),
        }),
        current(data),
        hourly(data),
        weekly(data),
        sky(data),
        ui.row({
            w = WIDTH,
            gap = 8,
            ui.column({
                gap = 2,
                grow = 1,
                center = false,
                note(status, if phase == "failed" or phase == "cache-failed" then "yellow" else nil),
                note(source),
            }),
            ui.row({
                pad = 6,
                radius = 6,
                fill = "foreground/0.07",
                hover = look.hover,
                help = "Refresh local weather",
                onClick = refresh,
                ui.symbol({ name = "arrow.clockwise", w = 13, h = 13, color = MUTED }),
            }),
        }),
    })
end
