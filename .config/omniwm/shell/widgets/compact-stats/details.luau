--!strict
local requireModule = require
local look = requireModule("../../lib/look")
local actions = requireModule("../../lib/actions")
local recent = requireModule("../../lib/recent-sample")

type Process = { name: string, pid: number, value: number }
type Device = "gpu" | "cpu" | "memory"
type Sample = {
    time: number,
    cores: { [string]: string },
    gpuStatus: string?,
    gpu: { Process }?,
    cpu: { Process }?,
    memory: { Process }?,
}
type Point = { tick: number, usage: { [Device]: number? } }
type History = { [number]: Point }

local COLUMN = 214
local INNER = COLUMN - 24
local OVERVIEW = 218
local WINDOW = 15 * 60
local CADENCE = 60
local INTERVALS = WINDOW / CADENCE
local SLOTS = INTERVALS + 1
local TRACK = "foreground/0.10"
local MUTED = "secondaryForeground"
local RING = "M12 2.5 A9.5 9.5 0 1 1 12 21.5 A9.5 9.5 0 1 1 12 2.5"

-- The bar collects these same native metrics even when its popout is closed.
-- Use time buckets so sleeping or hiding the bar leaves gaps, not a compressed timeline.
local function remember(ctx: Context): (History, number)
    local saved = ctx.state.usageHistory :: History?
    local tick = math.floor(os.time() / CADENCE)
    local previous = ctx.state.usageTick :: number?
    local history: History = if saved and (not previous or tick >= previous) then saved else {}
    if history ~= saved then
        ctx.state.usageHistory = history
    end
    ctx.state.usageTick = tick
    local memory = ctx.data.memory
    history[tick % SLOTS] = { tick = tick, usage = { gpu = ctx.data.gpu, cpu = ctx.data.cpu, memory = memory } }
    return history, tick
end

local function rankings(ctx: Context): (Sample?, { [Device]: { Process }? }, { [Device]: boolean })
    local sample = recent.current(ctx, "compact-stats.sample") :: Sample?
    local lists: { [Device]: { Process }? } = {}
    local cached: { [Device]: boolean } = {}
    local devices: { Device } = { "gpu", "cpu", "memory" }
    for _, device in devices do
        local fresh = if not sample
            then nil
            elseif device == "gpu" then sample.gpu
            elseif device == "cpu" then sample.cpu
            else sample.memory
        lists[device], cached[device] = recent.keep(ctx, "ranking." .. device, fresh)
    end
    return sample, lists, cached
end

local function percent(ctx: Context, value: number?): string
    return if value ~= nil then ctx.format.percent(value / 100) else "—"
end

local function rate(ctx: Context, value: number?): string
    return if value ~= nil then ctx.format.bytes(value, "file") .. "/s" else "—"
end

local function note(text: string, width: number?): Element
    return look.text({ text = text, size = 10, color = MUTED, maxWidth = width or INNER, lines = 2 })
end

local function dot(color: Color): Element
    return ui.box({ w = 6, h = 6, radius = 3, fill = color })
end

local function pair(label: string, value: string, indicator: Color?): Element
    local props: Props = {
        w = INNER,
        gap = 5,
        look.text({ text = label, size = 11, grow = 1, color = MUTED }),
    }
    if indicator then
        props[#props + 1] = dot(indicator)
    end
    props[#props + 1] = look.text({ text = value, size = 11, weight = "medium" })
    return ui.row(props)
end

local function donut(ctx: Context, value: number?, color: Color): Element
    local size = 63
    local p: Props = {
        w = size,
        h = size,
        ui.path({ w = size, h = size, viewBox = { 0, 0, 24, 24 }, d = RING, border = TRACK, borderWidth = 2.4 }),
    }
    local fraction = math.clamp((value or 0) / 100, 0, 1)
    if fraction > 0 then
        local angle = fraction * 2 * math.pi
        local arc = if fraction == 1
            then RING
            else string.format(
                "M12 2.5 A9.5 9.5 0 %d 1 %.3f %.3f",
                if fraction > 0.5 then 1 else 0,
                12 + 9.5 * math.sin(angle),
                12 - 9.5 * math.cos(angle)
            )
        table.insert(
            p,
            ui.path({ w = size, h = size, viewBox = { 0, 0, 24, 24 }, d = arc, border = color, borderWidth = 2.4 })
        )
    end
    p[#p + 1] = look.text({ text = percent(ctx, value), size = 16, weight = "semibold" })
    return ui.stack(p)
end

local function coreBars(ctx: Context, sample: Sample?, detail: CPUDetail?): Element
    if not detail or #detail.cores == 0 then
        return note("Sampling individual cores…")
    end
    local h = 28
    local gap = if #detail.cores <= 16 then 4 else 1
    local w = math.min(20, (INNER - (#detail.cores - 1) * gap) / #detail.cores)
    local bars: Props = { w = INNER, gap = gap }
    local efficiency, performance = false, false
    for index, value in detail.cores do
        local kind = sample and sample.cores[tostring(index)]
        efficiency = efficiency or kind == "E"
        performance = performance or kind == "P"
        local label = if kind == "E" then "Efficiency" elseif kind == "P" then "Performance" else "CPU"
        local color = if kind == "E" then "teal" elseif kind == "P" then "blue" else "accent"
        local bar: Props = {
            w = w,
            h = h,
            help = string.format("%s core %d: %s", label, index, percent(ctx, value)),
            fill = TRACK,
            radius = 2,
        }
        if value > 0 then
            table.insert(
                bar,
                ui.box({ w = w, h = h * math.clamp(value / 100, 0, 1), align = "bottom", fill = color, radius = 2 })
            )
        end
        table.insert(bars, ui.stack(bar))
    end
    local legend: Props = { w = INNER, gap = 12 }
    if efficiency then
        legend[#legend + 1] = ui.row({ gap = 4, dot("teal"), note("Efficiency") })
    end
    if performance then
        legend[#legend + 1] = ui.row({ gap = 4, dot("blue"), note("Performance") })
    end
    return ui.column({ w = INNER, gap = 4, center = false, note("Per-core utilization"), ui.row(bars), ui.row(legend) })
end

local function trend(history: History, tick: number, device: Device, color: Color): (Element, number?, number?)
    local height = 46
    local graph: Props = { w = INNER, h = height, fill = "foreground/0.05", radius = 4 }
    local points: { string } = {}
    local linked = false
    local hasLine = false
    local count, sum, peak = 0, 0, 0
    for offset = 0, INTERVALS do
        local at = tick - INTERVALS + offset
        local entry = history[at % SLOTS]
        local value = if entry and entry.tick == at then entry.usage[device] else nil
        if value ~= nil then
            local x = 2 + offset * (INNER - 4) / INTERVALS
            local y = height - 2 - math.clamp(value / 100, 0, 1) * (height - 4)
            table.insert(points, string.format("%s%.1f %.1f", if linked then "L" else "M", x, y))
            hasLine = hasLine or linked
            linked = true
            count += 1
            sum += value
            peak = math.max(peak, value)
        else
            linked = false
        end
    end
    if hasLine then
        table.insert(
            graph,
            ui.path({ w = INNER, h = height, d = table.concat(points, " "), border = color, borderWidth = 1.6 })
        )
    else
        table.insert(graph, note("Collecting history…"))
    end
    return ui.column({
        w = INNER,
        center = false,
        gap = 3,
        ui.stack(graph),
        pair("15 minutes ago", "Now"),
    }),
        if count > 0 then sum / count else nil,
        if count > 0 then peak else nil
end

local function overview(
    ctx: Context,
    value: number?,
    color: Color,
    label: string,
    plot: Element,
    breakdown: Element
): Element
    return ui.column({
        w = INNER,
        center = false,
        gap = 8,
        ui.row({ w = INNER, gap = 10, donut(ctx, value, color), note(label, 110) }),
        plot,
        breakdown,
    })
end

local function pressure(ctx: Context, value: number?): Element
    local text = percent(ctx, value)
    local color: Color? = nil
    if value and value >= 90 then
        text ..= " · High"
        color = "error"
    elseif value and value >= 80 then
        text ..= " · Elevated"
        color = "warning"
    end
    return pair("Pressure", text, color)
end

local function memoryOverview(ctx: Context, plot: Element, data: MemoryDetail?): Element
    local amount = if data
        then ctx.format.bytes(data.app + data.wired + data.compressed) .. " used\nof " .. ctx.format.bytes(data.total)
        else "Used memory"
    local breakdown = if data
        then ui.column({
            w = INNER,
            gap = 4,
            center = false,
            pressure(ctx, data.pressure),
            pair("Swap used", if data.swap then ctx.format.bytes(data.swap.used) else "—"),
            pair("Compressed", ctx.format.bytes(data.compressed)),
            pair("Wired", ctx.format.bytes(data.wired)),
        })
        else note("Waiting for memory detail…")
    return overview(ctx, data and data.usedPercent, "teal", amount, plot, breakdown)
end

local function heading(title: string, symbol: string, color: Color): Element
    return ui.row({
        w = INNER,
        gap = 6,
        look.glyph({ name = symbol, w = 15, h = 15, color = color }),
        look.text({ text = title, size = 14, weight = "semibold" }),
    })
end

local function throughput(
    ctx: Context,
    title: string,
    symbol: string,
    downLabel: string,
    down: number?,
    upLabel: string,
    up: number?
): Element
    local function metric(label: string, arrow: string, value: number?, color: Color): Element
        return ui.column({
            w = (INNER - 8) / 2,
            gap = 2,
            center = false,
            ui.row({ gap = 4, look.glyph({ name = arrow, w = 10, h = 10, color = color }), note(label) }),
            look.text({
                text = rate(ctx, value),
                size = 16,
                weight = "semibold",
                lines = 1,
                color = if ctx.data.appearance == "dark" then color else "foreground",
            }),
        })
    end
    return look.group({
        w = COLUMN,
        gap = 8,
        heading(title, symbol, if title == "Disk" then "orange" else "cyan"),
        ui.row({
            w = INNER,
            gap = 8,
            metric(downLabel, "arrow.down", down, "green"),
            metric(upLabel, "arrow.up", up, "orange"),
        }),
    })
end

local function ranking(ctx: Context, mode: Device, processes: { Process }?, color: Color, empty: string): Element
    local rows: Props = { w = INNER, gap = 4, center = false }
    if not processes or #processes == 0 then
        table.insert(rows, note(if processes then "No activity this sample" else empty))
        return ui.column(rows)
    end
    local max = math.max(processes[1].value, 0.01)
    for _, entry in processes do
        local value: string
        local detail = string.format("%s · PID %d", entry.name, entry.pid)
        if mode == "cpu" then
            value = if entry.value < 0.1
                then "<" .. ctx.format.percent(0.001, 1)
                else ctx.format.percent(entry.value / 100, 1)
        elseif mode == "gpu" then
            value = (if entry.value < 0.1 then "<" .. ctx.format.number(0.1, 1) else ctx.format.number(entry.value, 1))
                .. " ms/s"
        else
            value = ctx.format.bytes(entry.value)
        end
        local valueWidth = ctx.format.measure(value, { size = 11, weight = "medium" })
        table.insert(
            rows,
            ui.column({
                w = INNER,
                gap = 2,
                help = detail,
                ui.row({
                    w = INNER,
                    gap = 5,
                    look.text({ text = entry.name, size = 11, grow = 1, maxWidth = INNER - valueWidth - 7, lines = 1 }),
                    look.text({ text = value, size = 11, weight = "medium" }),
                }),
                ui.progress({
                    w = INNER,
                    h = 2,
                    value = math.clamp(entry.value / max, 0, 1),
                    fill = TRACK,
                    color = color,
                }),
            })
        )
    end
    return ui.column(rows)
end

local function column(
    title: string,
    symbol: string,
    color: Color,
    overview: Element,
    subtitle: string,
    list: Element
): Element
    return look.group({
        w = COLUMN,
        h = 526,
        gap = 7,
        heading(title, symbol, color),
        ui.column({ w = INNER, h = OVERVIEW, center = false, overview }),
        ui.box({ w = INNER, h = 1, fill = TRACK }),
        look.text({ text = "Top processes", size = 12, weight = "semibold" }),
        note(subtitle),
        list,
    })
end

local function popout(ctx: Context): Element
    local sample, lists, cached = rankings(ctx)
    local missing = "No process reading available"
    local function rankingLabel(device: Device, label: string): string
        return if cached[device] then label .. " · Last sample" else label
    end
    local gpuMissing = if sample and sample.gpuStatus == "unsupported"
        then "macOS did not expose GPU process counters"
        else missing
    local history, tick = remember(ctx)
    local gpuPlot, gpuAverage, gpuPeak = trend(history, tick, "gpu", "purple")
    local cpuPlot = trend(history, tick, "cpu", "blue")
    local memoryPlot = trend(history, tick, "memory", "teal")
    local gpuBreakdown = ui.column({
        w = INNER,
        center = false,
        gap = 4,
        pair("Recent average", percent(ctx, gpuAverage)),
        pair("Recent peak", percent(ctx, gpuPeak)),
    })
    local phase = ctx.select("vars", "compact-stats.phase")
    local cutoff = ctx.state.captureUntil :: number?
    if cutoff and os.time() <= cutoff then
        ctx.state.cpuSnapshot = ctx.data.cpuDetail or ctx.state.cpuSnapshot
        ctx.state.memorySnapshot = ctx.data.memoryDetail or ctx.state.memorySnapshot
        ctx.state.diskSnapshot = ctx.data.diskActivity or ctx.state.diskSnapshot
        ctx.state.networkSnapshot = ctx.data.network or ctx.state.networkSnapshot
        if phase == "sampling" then
            ctx.state.captureStarted = true
        elseif ctx.state.captureStarted then
            ctx.state.captureUntil = nil
            ctx.state.captureStarted = nil
        end
    end
    local disk = ctx.state.diskSnapshot :: DiskActivity?
    local network = ctx.state.networkSnapshot :: { down: number, up: number }?
    local width = 3 * COLUMN + 2 * 8
    return look.panel(ctx, {
        w = width + 24,
        pad = 12,
        gap = 8,
        scroll = true,
        ui.row({
            gap = 8,
            column(
                "GPU",
                "cube",
                "purple",
                overview(ctx, ctx.data.gpu, "purple", "Device utilization", gpuPlot, gpuBreakdown),
                rankingLabel("gpu", "GPU time per second"),
                ranking(ctx, "gpu", lists.gpu, "purple", gpuMissing)
            ),
            column(
                "CPU",
                "cpu",
                "blue",
                overview(
                    ctx,
                    ctx.data.cpu,
                    "blue",
                    "Total across\nall logical cores",
                    cpuPlot,
                    coreBars(ctx, sample, ctx.state.cpuSnapshot :: CPUDetail?)
                ),
                rankingLabel("cpu", "100% = one logical core"),
                ranking(ctx, "cpu", lists.cpu, "blue", missing)
            ),
            column(
                "Memory",
                "memorychip",
                "teal",
                memoryOverview(ctx, memoryPlot, ctx.state.memorySnapshot :: MemoryDetail?),
                rankingLabel("memory", "Physical footprint"),
                ranking(ctx, "memory", lists.memory, "teal", missing)
            ),
        }),
        ui.row({
            w = width,
            gap = 8,
            throughput(ctx, "Disk", "internaldrive", "Read", disk and disk.read, "Write", disk and disk.write),
            throughput(
                ctx,
                "Network",
                "network",
                "Download",
                network and network.down,
                "Upload",
                network and network.up
            ),
            -- In 0.9.5 app-open is for hosted OmniShell apps. The shell's
            -- bundle opener delegates directly to macOS Launch Services.
            actions.row(
                "waveform.path.ecg",
                "Open Activity Monitor",
                "notifications open com.apple.ActivityMonitor",
                COLUMN
            ),
        }),
        note(
            if phase == "sampling"
                then "Sampling…"
                elseif phase == "failed" then "Could not take a new snapshot."
                elseif
                    cached.gpu
                    or cached.cpu
                    or cached.memory
                then "Some process lists show the last available sample."
                elseif sample then "Process snapshot · Includes counters available to this user"
                else "Process rankings are sampled when opening Stats.",
            width
        ),
    })
end

return {
    popout = popout,
    remember = function(ctx: Context)
        remember(ctx)
    end,
}
