--!strict

local SKY_WIDTH = 386
local SKY_HEIGHT = 116
local SKY_VIEW = { 0, 0, SKY_WIDTH, SKY_HEIGHT }
local MOON_VIEW = { 0, 0, 56, 56 }
local MOON_SIZE = 64

type Palette = { top: string, bottom: string, cloud: Color, light: Color }
local DAY: Palette = { top = "#173E76", bottom = "#2A6089", cloud = "#D8ECFC3B", light = "#FFE5B3" }
local NIGHT: Palette = { top = "#161B38", bottom = "#303B61", cloud = "#9DAEDC2B", light = "#DFE8FF" }
local OVERCAST: Palette = { top = "#343F58", bottom = "#4B5D73", cloud = "#BDD1E52E", light = "#DAECFF" }
local WET: Palette = { top = "#1D2944", bottom = "#3B526A", cloud = "#A1BCD43B", light = "#C8EBFF" }
local STORM: Palette = { top = "#25243D", bottom = "#414661", cloud = "#ABB0CC3B", light = "#F2DFFF" }
local SNOW: Palette = { top = "#304155", bottom = "#476072", cloud = "#DAECF226", light = "#E9FAFF" }

local function skyPath(d: string, fill: Color?, border: Color?, stroke: number?): Element
    return ui.path({
        w = SKY_WIDTH,
        h = SKY_HEIGHT,
        viewBox = SKY_VIEW,
        d = d,
        fill = fill,
        border = border,
        borderWidth = stroke,
    })
end

local function disc(x: number, y: number, r: number): string
    return string.format(
        "M%.2f %.2f a%.2f %.2f 0 1 0 %.2f 0 a%.2f %.2f 0 1 0 %.2f 0Z",
        x - r,
        y,
        r,
        r,
        2 * r,
        r,
        r,
        -2 * r
    )
end

local function classify(code: number, day: boolean): (string, Palette)
    if code >= 95 then
        return "storm", STORM
    end
    if (code >= 71 and code <= 77) or code == 85 or code == 86 then
        return "snow", SNOW
    end
    if code >= 51 then
        return "rain", WET
    end
    if code == 45 or code == 48 then
        return "fog", if day then OVERCAST else NIGHT
    end
    if code == 3 then
        return "overcast", if day then OVERCAST else NIGHT
    end
    return if code == 2 then "partly cloudy" else "clear", if day then DAY else NIGHT
end

local function light(code: number, day: boolean): Color
    local _, palette = classify(code, day)
    return palette.light
end

-- Lay overlapping gradient bands inside the rounded silhouette. ui.glass can
-- paint a gradient, but this OmniWM version cannot round its corners.
local SKY_RADIUS = 12
local BANDS = 25
local function inset(y: number): number
    local corner = math.max(0, SKY_RADIUS - math.min(y, SKY_HEIGHT - y))
    return SKY_RADIUS - math.sqrt(SKY_RADIUS ^ 2 - corner ^ 2)
end

local function gradient(props: Props, palette: Palette)
    local function blend(i: number, t: number): number
        local a = tonumber(string.sub(palette.top, i, i + 1), 16) or 0
        local b = tonumber(string.sub(palette.bottom, i, i + 1), 16) or 0
        return math.round(a + (b - a) * t)
    end
    for index = 0, BANDS - 1 do
        local y = index * SKY_HEIGHT / BANDS
        local bottom = math.min(SKY_HEIGHT, (index + 1) * SKY_HEIGHT / BANDS + 0.6)
        local function edge(at: number): number
            -- The panel fill already rounds the silhouette; keep bands inside it.
            return math.max(inset(at), inset(at + (if at < SKY_HEIGHT / 2 then -0.3 else 0.3)))
        end
        local left, right = edge(y), edge(bottom)
        local color =
            string.format("#%02X%02X%02X", blend(2, index / BANDS), blend(4, index / BANDS), blend(6, index / BANDS))
        local d = string.format(
            "M%.2f %.2fH%.2fL%.2f %.2fH%.2fZ",
            left,
            y,
            SKY_WIDTH - left,
            SKY_WIDTH - right,
            bottom,
            right
        )
        table.insert(props, skyPath(d, color))
    end
end

local function sky(code: number, day: boolean, content: Element): Element
    local kind, palette = classify(code, day)
    local props: Props = {
        w = SKY_WIDTH,
        h = SKY_HEIGHT,
        radius = SKY_RADIUS,
        fill = palette.top,
    }
    gradient(props, palette)

    if kind == "clear" or kind == "partly cloudy" then
        if day then
            table.insert(props, skyPath(disc(323, 50, 48), "#FAD8A314"))
            table.insert(props, skyPath(disc(323, 50, 34), "#FAD8A31C"))
            table.insert(props, skyPath(disc(323, 50, 21), "#FFE5B329"))
        else
            table.insert(props, skyPath(disc(319, 52, 49), "#889FEE14"))
            table.insert(props, skyPath(disc(319, 52, 37), "#AABAF714"))
            table.insert(
                props,
                skyPath(
                    disc(239, 19, 1)
                        .. disc(272, 10, 1.35)
                        .. disc(299, 27, 1)
                        .. disc(331, 15, 1.15)
                        .. disc(363, 21, 1.15)
                        .. disc(371, 61, 0.9)
                        .. disc(346, 79, 1.2),
                    "#DCE8FF94"
                )
            )
            table.insert(props, skyPath("M253 39h6m-3-3v6M356 48h6m-3-3v6", nil, "#DCE8FF6E", 0.85))
        end
    end
    if kind ~= "clear" then
        table.insert(
            props,
            skyPath(
                "M129 66C163 61 171 42 198 43C204 25 230 20 249 33C266 29 283 39 291 50C318 41 335 46 353 56C371 54 381 55 386 59V74C345 79 306 68 266 72C219 77 158 74 129 66Z",
                palette.cloud
            )
        )
        table.insert(
            props,
            skyPath(
                "M98 116C154 108 201 105 237 95C263 79 290 89 305 85C324 79 332 77 349 82C367 75 379 78 386 81V104Q386 116 374 116Z",
                palette.cloud
            )
        )
    end
    if kind == "fog" then
        table.insert(props, skyPath("M198 51H374M159 73H349M211 94H381", nil, "#E3EDF833", 3.5))
    elseif kind == "rain" or kind == "storm" then
        table.insert(
            props,
            skyPath(
                "M228 59l-8 15m25-11-9 18m26-9-8 17m26-20-8 16m25-18-10 20m28-15-12 24m28-15-9 17m26-20-11 20m27-17-9 18",
                nil,
                "#B8DFFF4C",
                1.15
            )
        )
        if kind == "storm" then
            table.insert(props, skyPath("M354 22l-11 17h10l-8 17 20-22h-11l8-12Z", "#F2DFFF3B"))
        end
    elseif kind == "snow" then
        table.insert(
            props,
            skyPath(
                disc(232, 66, 1.55)
                    .. disc(252, 85, 1.2)
                    .. disc(275, 63, 1.3)
                    .. disc(288, 91, 1.7)
                    .. disc(319, 69, 1.3)
                    .. disc(337, 94, 1.1)
                    .. disc(357, 67, 1.5)
                    .. disc(370, 91, 1.65),
                "#E9FAFF80"
            )
        )
    end
    table.insert(props, content)
    return ui.stack(props)
end

-- Original lunar illustration, not a map of named surface features. The terminator
-- is an exact projected ellipse for the supplied cycle and shades the whole texture.
local function moon(cycle: number?): Element
    local rim = disc(28, 28, 22)
    local function path(d: string, fill: Color?, border: Color?, stroke: number?): Element
        return ui.path({
            w = MOON_SIZE,
            h = MOON_SIZE,
            viewBox = MOON_VIEW,
            d = d,
            fill = fill,
            border = border,
            borderWidth = stroke,
        })
    end
    if type(cycle) ~= "number" or not (cycle >= 0 and cycle <= 1) then
        return path(rim, "surface", "secondaryForeground/0.32", 0.8)
    end
    local props: Props = {
        w = MOON_SIZE,
        h = MOON_SIZE,
        path(disc(28, 28, 26), "blue/0.08"),
        path(disc(28, 28, 24), "blue/0.11"),
        path(rim, "#A7ABB7"),
        path("M8 29C7 17 16 9 27 8C38 7 47 15 48 27C47 20 40 17 38 23C35 29 42 35 39 43C26 51 12 42 8 29Z", "#D8D9DB"),
        path(
            "M12 24C11 19 17 15 22 15C26 13 32 15 32 20C32 23 27 22 25 25C23 29 19 29 16 27ZM32 27C35 24 40 23 43 27C47 31 43 38 38 39C34 38 37 34 33 33C28 32 28 29 32 27ZM16 37C18 32 24 34 27 36C31 39 27 44 22 44C18 44 15 41 16 37Z",
            "#818799D1"
        ),
        path(
            disc(18.6, 13.8, 2.75)
                .. disc(33, 14, 2.15)
                .. disc(12.5, 31.7, 2.15)
                .. disc(27.6, 40, 3.1)
                .. disc(37.5, 34, 2.5)
                .. disc(40, 19.5, 1.75)
                .. disc(33, 45, 1.35),
            "#EFF0EBA6"
        ),
        path(
            disc(18.1, 13.2, 1.85)
                .. disc(32.6, 13.6, 1.34)
                .. disc(12.1, 31.2, 1.32)
                .. disc(27, 39.3, 2.15)
                .. disc(36.9, 33.5, 1.61)
                .. disc(39.7, 19.1, 1.02)
                .. disc(32.7, 44.7, 0.65),
            "#656E83BA"
        ),
        path(
            disc(24.4, 17.6, 0.75)
                .. disc(29, 10.9, 0.64)
                .. disc(22, 32, 0.7)
                .. disc(30.2, 23, 0.74)
                .. disc(18, 33.1, 0.62)
                .. disc(44.1, 30.6, 0.85)
                .. disc(16.6, 41.6, 0.8)
                .. disc(39.2, 41.2, 0.8),
            "#767F927A"
        ),
    }
    local cosine = math.cos(2 * math.pi * cycle)
    if cosine > -0.9999 then
        local waxing = cycle <= 0.5
        local shadow = if cosine > 0.9999
            then rim
            else string.format(
                "M28 6 A22 22 0 0 %d 28 50 A%.3f 22 0 0 %d 28 6Z",
                if waxing then 0 else 1,
                math.max(0.001, 22 * math.abs(cosine)),
                if (waxing and cosine >= 0) or (not waxing and cosine < 0) then 0 else 1
            )
        table.insert(props, path(shadow, "#11172BE6"))
    end
    table.insert(props, path(rim, nil, "#B8C7E252", 0.65))
    return ui.stack(props)
end

return { sky = sky, moon = moon, light = light, width = SKY_WIDTH }
