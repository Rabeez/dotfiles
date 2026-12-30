--!strict
local requireModule = require
local data = requireModule("./world-map-data") :: { coastline: { string }, borders: { string } }

local WIDTH = 430
local HEIGHT = 224
local VIEW = { 0, 0, WIDTH, HEIGHT }

export type Marker = { lat: number, lon: number, label: string, color: Color, isLocal: boolean }

local function project(lon: number, lat: number): (number, number)
    -- Natural Earth 1. Keep these coordinates in sync with the offline geometry generator.
    local longitude, latitude = math.rad(lon), math.rad(lat)
    local p2 = latitude ^ 2
    local p4 = p2 ^ 2
    local x = longitude * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * p2 * (0.003971 - 0.001529 * p2)))
    local y = latitude * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)))
    return 215 + x * 76, 111 - y * 76
end

type Coordinate = { number }

local function point(x: number, y: number): string
    return string.format("%.2f %.2f", x, y)
end

local function footprint(): string
    local points = {}
    for lat = 90, -90, -2 do
        table.insert(points, point(project(-180, lat)))
    end
    for lat = -90, 90, 2 do
        table.insert(points, point(project(180, lat)))
    end
    return "M" .. table.concat(points, "L") .. "Z"
end

-- Approximate north/south excursions at map scale. Equatorial bends follow US State
-- Dept. Bulletin 31 (2012). Match seam latitudes at ±180°, never join across.
local DATE_LINE: { { Coordinate } } = {
    { { 180, 90 }, { 180, 75 } },
    { { -180, 75 }, { -172.5, 70.5 }, { -168.9, 65.8 }, { -168.6, 64 }, { -180, 60 } },
    { { 180, 60 }, { 172.5, 57 }, { 172.5, 52 }, { 180, 48 }, { 180, -2.51 } },
    {
        { -180, -2.51 },
        { -158.49, -2.51 },
        { -158.49, -0.23 },
        { -160.64, 1.5 },
        { -160.64, 4.94 },
        { -155.53, 4.94 },
        { -150, -9.91 },
        { -150, -11.65 },
        { -154.57, -11.65 },
        { -156.08, -5.84 },
        { -169.4, -5.84 },
        { -170.99, -9.43 },
        { -171.29, -11.06 },
        { -171, -13.97 },
        { -171.24, -14.43 },
        { -172.5, -15 },
        { -180, -26 },
        { -172.5, -26 },
        { -172.5, -45 },
        { -180, -45 },
    },
    { { 180, -45 }, { 180, -90 } },
}

local function dateLine(): string
    local commands = {}
    for _, section in DATE_LINE do
        local x, y = project(section[1][1], section[1][2])
        table.insert(commands, "M" .. point(x, y))
        local ink = true
        local remaining = 2.7
        for i = 2, #section do
            local from, to = section[i - 1], section[i]
            -- Sample in geographic space first, so a straight meridian bends with the map.
            local steps = math.ceil(math.max(math.abs(to[1] - from[1]), math.abs(to[2] - from[2])))
            for step = 1, steps do
                local fraction = step / steps
                local nx, ny = project(from[1] + (to[1] - from[1]) * fraction, from[2] + (to[2] - from[2]) * fraction)
                local dx, dy = nx - x, ny - y
                local length = math.sqrt(dx * dx + dy * dy)
                local distance = 0
                while length - distance >= remaining do
                    distance += remaining
                    table.insert(
                        commands,
                        (if ink then "L" else "M") .. point(x + dx * distance / length, y + dy * distance / length)
                    )
                    ink = not ink
                    remaining = if ink then 2.7 else 2.1
                end
                if ink then
                    table.insert(commands, "L" .. point(nx, ny))
                end
                remaining -= length - distance
                x, y = nx, ny
            end
        end
    end
    return table.concat(commands)
end

local outlinePath = footprint()
local dateLinePath = dateLine()

local function render(markers: { Marker }): Element
    local props: Props = {
        w = WIDTH,
        h = HEIGHT,
        ui.path({
            w = WIDTH,
            h = HEIGHT,
            viewBox = VIEW,
            d = outlinePath,
            fill = "surface",
            border = "foreground/0.15",
            borderWidth = 0.8,
        }),
    }
    for _, path in data.borders do
        table.insert(
            props,
            ui.path({ w = WIDTH, h = HEIGHT, viewBox = VIEW, d = path, border = "foreground/0.20", borderWidth = 0.5 })
        )
    end
    for _, path in data.coastline do
        table.insert(
            props,
            ui.path({ w = WIDTH, h = HEIGHT, viewBox = VIEW, d = path, border = "foreground/0.34", borderWidth = 0.75 })
        )
    end
    table.insert(
        props,
        ui.path({
            w = WIDTH,
            h = HEIGHT,
            viewBox = VIEW,
            d = dateLinePath,
            border = "foreground/0.20",
            borderWidth = 1.1,
        })
    )
    for _, marker in markers do
        local x, y = project(marker.lon, marker.lat)
        table.insert(
            props,
            ui.box({
                w = 7,
                h = 7,
                radius = 3.5,
                fill = if marker.isLocal then marker.color else nil,
                border = marker.color,
                borderWidth = 1.25,
                dx = x - WIDTH / 2,
                dy = y - HEIGHT / 2,
                help = marker.label,
            })
        )
    end
    return ui.stack(props)
end

return { render = render }
