--!strict
local requireModule = require
local look = requireModule("../lib/look")

local ICON_FONT = "Maple Mono NF"

type Reading = {
    city: string,
    country: string,
    temperature: number,
    feels_like: number,
    precipitation_chance: number?,
    wind_speed: number,
    humidity: number,
    condition: string,
    icon: string,
}

local function render(ctx: Context): Element
    local provider = ctx.instance and ctx.instance.provider
    local state = if provider then provider.state.weather else nil
    local weather: Reading? = if state and type(state.reading) == "table" then state.reading else nil
    local refreshing = state and state.refreshing == true
    local failed = (state and state.failed == true)
        or (provider and (provider.status == "failed" or provider.status == "exited"))
    local lines = { "Weather" }
    if refreshing then
        table.insert(lines, "Refreshing…")
    elseif failed then
        table.insert(
            lines,
            if weather then "Fetch failed — showing last reading" else "Fetch failed — no reading yet"
        )
    end
    if weather then
        local location = table.concat({ weather.city, weather.country }, ", "):gsub("^, ", ""):gsub(", $", "")
        if location ~= "" then
            table.insert(lines, location)
        end
        table.insert(lines, weather.condition)
        -- The native tooltip uses the system font, which cannot render Nerd Font units.
        table.insert(lines, "Temperature: " .. weather.temperature .. "°C")
        table.insert(lines, "Feels like: " .. weather.feels_like .. "°C")
        table.insert(lines, "Wind: " .. weather.wind_speed .. " km/h")
        table.insert(lines, "Humidity: " .. weather.humidity .. "%")
        local precipitation = weather.precipitation_chance
        table.insert(
            lines,
            "Precipitation chance: "
                .. (if type(precipitation) == "number" then precipitation .. "%" else "Unavailable")
        )
    elseif provider and provider.status == "not_approved" then
        table.insert(lines, "Approve the weather program in OmniWM Settings")
    elseif not failed then
        table.insert(lines, "Waiting for first reading")
    end
    local scale = look.scale(ctx)
    local children: { Element } = {}
    if refreshing or failed then
        table.insert(
            children,
            ui.text({
                text = if refreshing then " " else " ",
                font = ICON_FONT,
                size = 12 * scale,
                color = "yellow",
            })
        )
    end
    if weather then
        table.insert(children, ui.text({ text = weather.icon .. " ", font = ICON_FONT, size = 12 * scale }))
    end
    local text = if weather then weather.temperature .. "°C" else "—"
    table.insert(children, ui.text({ text = text, size = 13 * scale }))
    if provider and provider.status == "running" and not refreshing then
        table.insert(lines, "Click to refresh")
    end
    return look.bar(ctx, {
        gap = 0,
        hover = look.hover,
        help = table.concat(lines, "\n"),
        onClick = function()
            if not refreshing and provider and provider.status == "running" then
                local _, err = omniwm.provider.send("refresh", {}, nil, nil)
                if err then
                    omniwm.log(err)
                end
            end
        end,
        table.unpack(children),
    })
end

return { views = { bar = render } }
