--!strict
local requireModule = require
local look = requireModule("../../lib/look")
local actions = requireModule("../../lib/actions")

type App = { name: string, value: number, members: number }
type Sample = { time: number, energy: { App }?, energyStatus: string? }

local WIDTH = 278
local INNER = WIDTH - 24
local MUTED = "secondaryForeground"
local TRACK = "foreground/0.10"

local function note(text: string): Element
    return look.text({ text = text, size = 10, color = MUTED, maxWidth = INNER, lines = 2 })
end

local function pair(label: string, value: string): Element
    return ui.row({
        w = INNER,
        gap = 8,
        look.text({ text = label, size = 11, color = MUTED, grow = 1 }),
        look.text({ text = value, size = 11, weight = "medium" }),
    })
end

local function duration(minutes: number?): string
    -- The native estimate may be absent or use a negative sentinel while calculating.
    if not minutes or minutes <= 0 then
        return "Calculating…"
    end
    local whole = math.floor(minutes)
    return if whole >= 60 then string.format("~%dh %02dm", whole // 60, whole % 60) else string.format("~%dm", whole)
end

local function gauge(ctx: Context): Element
    local level = ctx.data.battery
    local fraction = math.clamp((level or 0) / 100, 0, 1)
    local tint = if ctx.data.charging
        then "green"
        elseif fraction <= 0.15 then "error"
        elseif fraction <= 0.25 then "warning"
        else "green"
    local width, height, inset = 81, 38, 3
    local cell: Props = { w = width, h = height, radius = 9, border = "foreground/0.45", borderWidth = 1, fill = TRACK }
    if fraction > 0 then
        cell[#cell + 1] = ui.box({
            align = "leading",
            dx = inset,
            w = (width - 2 * inset) * fraction,
            h = height - 2 * inset,
            radius = 6,
            fill = tint,
        })
    end
    return ui.row({
        w = INNER,
        h = 63,
        gap = 10,
        ui.row({
            gap = 2,
            ui.stack(cell),
            ui.box({ w = 4, h = 14, radius = 2, fill = "foreground/0.45" }),
        }),
        ui.column({
            gap = 1,
            center = false,
            look.text({ text = if level then ctx.format.percent(fraction) else "—", size = 16, weight = "semibold" }),
            note("Current charge"),
        }),
    })
end

local function info(ctx: Context): Element
    local power = ctx.data.power
    local charging = ctx.data.charging == true
    local rows: Props = { w = INNER, gap = 4, center = false }
    if power then
        local source = if power.source == "ac"
            then "Power adapter"
            elseif power.source == "ups" then "UPS"
            else "Battery"
        local status = if power.charged and power.source == "ac"
            then "Full"
            elseif charging then "Charging"
            elseif power.source == "ac" then "Not charging"
            else "Discharging"
        rows[#rows + 1] = pair("Power source", source .. " · " .. status)
        if charging then
            rows[#rows + 1] = pair("Estimated time to full", duration(power.full))
        elseif power.source ~= "ac" then
            rows[#rows + 1] = pair("Estimated time remaining", duration(power.remaining))
        end
        rows[#rows + 1] = pair("Low Power Mode", if power.lowPower then "On" else "Off")
        if power.health or power.cycles then
            local health = if power.health then ctx.format.percent(power.health / 100) else nil
            local cycles = if power.cycles then ctx.format.number(power.cycles, 0) else nil
            if health then
                rows[#rows + 1] = pair("Battery health", health)
            end
            if cycles then
                rows[#rows + 1] = pair("Cycle count", cycles)
            end
        end
    end
    return ui.column(rows)
end

local function latest(ctx: Context): Sample?
    local raw = ctx.select("vars", "compact-stats.sample")
    if type(raw) ~= "string" then
        return nil
    end
    local sample = json.decode(raw)
    if type(sample) ~= "table" or type(sample.time) ~= "number" or math.abs(ctx.data.seconds - sample.time) > 8 then
        return nil
    end
    return sample :: Sample
end

local function powerRate(ctx: Context, milliwatts: number): string
    if milliwatts >= 1000 then
        return ctx.format.number(milliwatts / 1000, 2) .. " W"
    end
    return (if milliwatts < 1 then "<1" else ctx.format.number(milliwatts, 0)) .. " mW"
end

local function ranking(ctx: Context, sample: Sample?): Element
    local apps = sample and sample.energy
    if not apps then
        return note(
            if not sample
                then "For rankings, approve Stats Sampler in OmniWM → Network & Permissions → Programs."
                elseif sample.energyStatus == "warming" then "Waiting for the next energy sample…"
                else "No per-app energy readings available yet."
        )
    end
    if #apps == 0 then
        return note("No app energy activity in this sample.")
    end
    local rows: Props = { w = INNER, gap = 4, center = false }
    local peak = math.max(apps[1].value, 0.01)
    for _, app in apps do
        local value = powerRate(ctx, app.value)
        local reserve = ctx.format.measure(value, { size = 11, weight = "medium" })
        rows[#rows + 1] = ui.column({
            w = INNER,
            gap = 2,
            help = if app.members > 1
                then string.format("%s · %d active processes", app.name, app.members)
                else app.name,
            ui.row({
                w = INNER,
                gap = 5,
                look.text({ text = app.name, size = 11, grow = 1, maxWidth = INNER - reserve - 7, lines = 1 }),
                look.text({ text = value, size = 11, weight = "medium" }),
            }),
            ui.progress({ w = INNER, h = 2, fill = TRACK, color = "green", value = math.clamp(app.value / peak, 0, 1) }),
        })
    end
    return ui.column(rows)
end

local function popout(ctx: Context): Element
    return look.panel(ctx, {
        w = WIDTH + 24,
        pad = 12,
        gap = 8,
        scroll = true,
        look.group({
            w = WIDTH,
            gap = 7,
            ui.row({
                w = INNER,
                gap = 6,
                look.glyph({ name = "battery.100percent", w = 16, h = 16, color = "green" }),
                look.text({ text = "Battery", size = 14, weight = "semibold" }),
            }),
            gauge(ctx),
            info(ctx),
            ui.box({ w = INNER, h = 1, fill = TRACK }),
            look.text({ text = "Top apps by energy use", size = 12, weight = "semibold" }),
            note("Power attributed to apps and processes"),
            ranking(ctx, latest(ctx)),
            note("Updates about every 2 s · System-wide draw is not included."),
        }),
        actions.row("gearshape", "Battery Settings…", "battery settings", WIDTH),
    })
end

return popout
