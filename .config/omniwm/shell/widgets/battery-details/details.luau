--!strict
local requireModule = require
local look = requireModule("../../lib/look")
local recent = requireModule("../../lib/recent-sample")

type App = { name: string, value: number, members: number }
type Sample = { time: number, energy: { App }?, energyStatus: string? }

local WIDTH = 336
local INNER = WIDTH - 24
local MUTED = "secondaryForeground"
local TRACK = "foreground/0.10"

local function note(text: string, color: Color?): Element
    return look.text({ text = text, size = 10, color = color or MUTED, maxWidth = INNER, lines = 2 })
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

local function chargeColor(ctx: Context): Color
    local level = ctx.data.battery
    return if level == nil
        then MUTED
        elseif ctx.data.charging then "green"
        elseif level <= 15 then "red"
        elseif level <= 25 then "yellow"
        else "green"
end

local function gauge(ctx: Context, tint: Color): Element
    local level = ctx.data.battery
    local fraction = math.clamp((level or 0) / 100, 0, 1)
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

local function powerStatus(power: Power?, charging: boolean): (string, string)
    if not power then
        return "Power source unavailable", if charging then "Charging" else "Status unavailable"
    end
    local source = if power.source == "ac"
        then "Power adapter"
        elseif power.source == "ups" then "UPS"
        else "Battery power"
    local status = if power.charged and power.source == "ac"
        then "Fully charged"
        elseif charging then "Charging"
        elseif power.source == "ac" then "Not charging"
        else "Discharging"
    return source, status
end

local function info(ctx: Context): Element
    local power = ctx.data.power
    local charging = ctx.data.charging == true
    local rows: Props = { w = INNER, gap = 6, center = false }
    if power then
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
    if not power then
        rows[#rows + 1] = note("Battery estimates and health details unavailable.")
    end
    return ui.column(rows)
end

local function remember(ctx: Context): ({ App }?, boolean, Sample?)
    local sample = recent.current(ctx, "compact-stats.sample") :: Sample?
    local apps, cached = recent.keep(ctx, "energy-ranking", if sample then sample.energy else nil)
    return apps, cached, sample
end

local function powerRate(ctx: Context, milliwatts: number): string
    if milliwatts >= 1000 then
        return ctx.format.number(milliwatts / 1000, 2) .. " W"
    end
    return (if milliwatts < 1 then "<1" else ctx.format.number(milliwatts, 0)) .. " mW"
end

local function ranking(ctx: Context, apps: { App }?, sample: Sample?): Element
    if not apps then
        return note(
            if not sample
                then "Energy rankings are sampled when opening Battery."
                elseif sample.energyStatus == "warming" then "Measuring app energy…"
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
    local apps, cached, sample = remember(ctx)
    local charging = ctx.data.charging == true
    local source, status = powerStatus(ctx.data.power, charging)
    local tint = chargeColor(ctx)
    local phase = ctx.select("vars", "compact-stats.phase")
    local footer = if phase == "sampling"
        then "Measuring app energy…"
        elseif phase == "failed" then "Could not take a new snapshot"
        elseif cached then "Showing last energy sample"
        elseif apps then "Energy snapshot"
        else "Waiting for energy data"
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
                fill = "foreground/0.07",
                ui.symbol({ name = "battery.100percent", w = 22, h = 18, color = tint }),
            }),
            ui.column({
                gap = 1,
                center = false,
                grow = 1,
                look.text({ text = "Battery", size = 16, weight = "bold" }),
                note(source),
            }),
            ui.row({
                pad = 5,
                radius = 5,
                fill = "foreground/0.07",
                note(status, if charging or (ctx.data.power and ctx.data.power.charged) then "green" else MUTED),
            }),
        }),
        look.group({
            w = WIDTH,
            gap = 8,
            center = false,
            look.text({ text = "Charge & battery health", size = 12, weight = "semibold" }),
            gauge(ctx, tint),
            ui.box({ w = INNER, h = 1, fill = TRACK }),
            info(ctx),
        }),
        look.group({
            w = WIDTH,
            gap = 7,
            center = false,
            look.text({ text = "Top apps by energy use", size = 12, weight = "semibold" }),
            note("Per-app estimates · excludes system-wide draw"),
            ranking(ctx, apps, sample),
        }),
        ui.row({
            w = WIDTH,
            gap = 8,
            ui.column({
                gap = 1,
                grow = 1,
                center = false,
                note(footer, if cached then "yellow" else nil),
                if cached then note("Reopen for a fresh snapshot") else ui.box({ w = 0, h = 0 }),
            }),
            ui.row({
                gap = 5,
                pad = 6,
                radius = 6,
                fill = "foreground/0.07",
                hover = look.hover,
                onClick = "battery settings",
                help = "Open Battery in System Settings",
                ui.symbol({ name = "gearshape", w = 13, h = 13, color = MUTED }),
                look.text({ text = "Battery Settings", size = 10, weight = "semibold" }),
            }),
        }),
    })
end

return { popout = popout, remember = remember }
