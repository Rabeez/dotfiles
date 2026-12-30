--!strict
local requireModule = require
local look = requireModule("../lib/look")

local WIDTH = 336
local INNER = WIDTH - 24
local MUTED = "secondaryForeground"
local TRACK = "foreground/0.10"
local REFRESH = "Refresh Agent Usage"
--  (U+EC81, nf-cod-openai) uses the original Codicon path so older Nerd Fonts work.
-- Microsoft, VS Code Codicons (CC BY 4.0): github.com/microsoft/vscode-codicons/blob/main/src/icons/openai.svg.
local OPENAI_GLYPH =
    "M13.67 6.1C13.98 5.21 13.91 4.23 13.44 3.42C12.58 1.93 10.72 1.4 9.19996 2.14C8.58996 1.43 7.70996 1 6.75996 1C5.03996 1 3.63996 2.35 3.52996 4.04C2.60996 4.22 1.79996 4.77 1.31996 5.59C0.459957 7.08 0.929957 8.96 2.33996 9.9C2.02996 10.79 2.09996 11.77 2.56996 12.58C3.16996 13.62 4.26996 14.2 5.38996 14.2C5.86996 14.2 6.35996 14.08 6.81996 13.86C7.42996 14.57 8.30996 14.99 9.25996 14.99C10.98 14.99 12.38 13.64 12.49 11.95C13.41 11.77 14.22 11.22 14.7 10.4C15.56 8.91 15.09 7.03 13.68 6.09L13.67 6.1ZM12.57 3.92C12.86 4.43 12.93 5.02 12.8 5.58L10.25 4.11C10.1 4.02 9.89996 4.02 9.74996 4.11L6.49996 5.99V4.84L9.49996 3.11C10.57 2.49 11.95 2.86 12.57 3.93V3.92ZM9.49996 8.87L7.99996 9.74L6.49996 8.87V7.14L7.99996 6.27L9.49996 7.14V8.87ZM4.49996 4.25C4.49996 3.01 5.50996 2 6.74996 2C7.32996 2 7.87996 2.23 8.29996 2.63L5.74996 4.1C5.59996 4.19 5.49996 4.35 5.49996 4.53V8.28L4.49996 7.7V4.24V4.25ZM2.17996 6.08C2.46996 5.57 2.94996 5.22 3.49996 5.05V7.99C3.49996 8.17 3.59996 8.33 3.74996 8.42L6.99996 10.3L5.99996 10.88L2.99996 9.15C1.92996 8.53 1.55996 7.15 2.17996 6.08ZM3.42996 12.08C3.13996 11.57 3.06996 10.98 3.19996 10.42L5.74996 11.89C5.82996 11.93 5.90996 11.96 5.99996 11.96C6.08996 11.96 6.16996 11.94 6.24996 11.89L9.49996 10.01V11.16L6.49996 12.89C5.42996 13.51 4.04996 13.14 3.42996 12.07V12.08ZM11.5 11.75C11.5 12.99 10.49 14 9.24996 14C8.66996 14 8.11996 13.77 7.69996 13.37L10.25 11.9C10.4 11.81 10.5 11.65 10.5 11.47V7.72L11.5 8.3V11.76V11.75ZM13.82 9.92C13.53 10.43 13.05 10.78 12.5 10.95V8.01C12.5 7.83 12.4 7.67 12.25 7.58L8.99996 5.7L9.99996 5.12L13 6.85C14.07 7.47 14.44 8.85 13.82 9.92Z"
-- Codex mark: github.com/lobehub/lobe-icons, packages/static-svg/icons/codex.svg.
local CODEX_MARK =
    "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z"

type Window = { label: string, remaining: number, limited: boolean, resetAt: number? }
type Credit = { balance: number, limited: boolean }
type Model = { name: string, tokens: number }
type Snapshot = {
    name: string,
    provider: string,
    windows: { Window },
    credits: Credit?,
    capReached: boolean?,
    activeDays: number?,
    totalSessions: number?,
    models: { Model },
    modelCount: number,
    updatedAt: number,
}

local function snapshot(ctx: Context): Snapshot?
    local raw = ctx.select("vars", "agent-usage.snapshot")
    if type(raw) == "string" and raw ~= ctx.state.snapshotRaw then
        ctx.state.snapshotRaw = raw
        local valid, decoded = pcall(json.decode, raw)
        if valid and type(decoded) == "table" and decoded.provider == "openai-codex" then
            ctx.state.snapshot = decoded
        end
    end
    return ctx.state.snapshot :: Snapshot?
end

local function exhausted(window: Window): boolean
    return window.limited or window.remaining <= 0
end

local function remaining(ctx: Context, window: Window): string
    if window.remaining > 0 and window.remaining < 1 then
        return "<1% left"
    end
    return ctx.format.percent(math.floor(window.remaining) / 100) .. " left"
end

local function quotaStatus(data: Snapshot?): (string, Color)
    if not data then
        return "Quota unknown", MUTED
    end
    local blocked = false
    local low = false
    for _, window in data.windows do
        blocked = blocked or exhausted(window)
        low = low or window.remaining <= 20
    end
    if blocked then
        local credits = data.credits
        if type(credits) == "table" and credits.balance > 0 and not credits.limited and data.capReached ~= true then
            return "Using credits", "blue"
        end
        return "Quota exhausted", "orange"
    end
    return if low then "Quota low" else "Quota available", if low then "yellow" else "green"
end

local function refresh()
    omniwm.invokeFlexCommand(REFRESH)
end

function render(ctx: Context): Element
    local data = snapshot(ctx)
    local status, tint = quotaStatus(data)
    local tip = { if data then data.name .. " · " .. data.provider else "Codex · openai-codex" }
    if data then
        for _, window in data.windows do
            table.insert(
                tip,
                window.label .. ": " .. (if window.limited then "Limit reached" else remaining(ctx, window))
            )
        end
    end
    table.insert(tip, status)
    return look.bar(ctx, {
        key = "agent-usage",
        hover = look.hover,
        menu = true,
        help = table.concat(tip, "\n"),
        onClick = function()
            refresh()
            omniwm.run("shell toggle agent-usage")
        end,
        ui.path({
            w = 14,
            h = 14,
            viewBox = { 0, 0, 16, 16 },
            d = OPENAI_GLYPH,
            fill = if tint == "orange" then tint else "foreground",
        }),
    })
end

local function note(text: string, color: Color?): Element
    return look.text({ text = text, size = 10, color = color or MUTED, maxWidth = INNER, lines = 2 })
end

local function pair(label: string, value: string, color: Color?): Element
    return ui.row({
        w = INNER,
        gap = 8,
        look.text({ text = label, size = 11, weight = "medium", maxWidth = INNER - 108, lines = 1, grow = 1 }),
        look.text({ text = value, size = 11, weight = "semibold", color = color }),
    })
end

local function meter(fraction: number, color: Color): Element
    return ui.progress({ w = INNER, h = 4, value = fraction, fill = TRACK, color = color })
end

local TILE = (INNER - 16) / 3
local RING = "M32 4 A28 28 0 1 1 32 60 A28 28 0 1 1 32 4"

local function donut(fraction: number, color: Color, value: string): Element
    local size = 68
    local props: Props = {
        w = size,
        h = size,
        ui.path({
            w = size,
            h = size,
            viewBox = { 0, 0, 64, 64 },
            d = RING,
            border = if fraction == 0 and color == "orange" then "orange/0.40" else TRACK,
            borderWidth = 4,
        }),
    }
    if fraction > 0 then
        local angle = fraction * 2 * math.pi
        local arc = if fraction >= 1
            then RING
            else string.format(
                "M32 4 A28 28 0 %d 1 %.3f %.3f",
                if fraction > 0.5 then 1 else 0,
                32 + 28 * math.sin(angle),
                32 - 28 * math.cos(angle)
            )
        table.insert(
            props,
            ui.path({ w = size, h = size, viewBox = { 0, 0, 64, 64 }, d = arc, border = color, borderWidth = 4 })
        )
    end
    local center = look.text({ text = value, size = 15, weight = "semibold", color = color })
    table.insert(props, center)
    return ui.stack(props)
end

local function tile(
    title: string,
    ring: Element,
    status: string,
    detail: string,
    color: Color,
    help: string?,
    extra: string?
): Element
    return ui.column({
        w = TILE,
        gap = 4,
        pad = 6,
        radius = 8,
        fill = "foreground/0.04",
        help = help,
        look.text({ text = title, size = 11, weight = "semibold", maxWidth = TILE - 12, lines = 1 }),
        ring,
        look.text({ text = status, size = 10, color = color, maxWidth = TILE - 12, lines = 1 }),
        ui.column({
            h = 25,
            gap = 1,
            look.text({ text = detail, size = 9, color = MUTED, maxWidth = TILE - 12, lines = 1 }),
            look.text({ text = extra or " ", size = 9, color = MUTED, maxWidth = TILE - 12, lines = 1 }),
        }),
    })
end

local function resetLabel(ctx: Context, deadline: number?): (string, string?, string?)
    if type(deadline) ~= "number" then
        return "Reset time unknown", nil, nil
    end
    local minutes = math.ceil((deadline - ctx.data.seconds) / 60)
    if minutes <= 0 then
        return "Reset time passed", "Awaiting update", nil
    end
    local day = ctx.format.date(deadline, "MMM d") or ""
    if ctx.format.date(deadline, "yyyy-MM-dd") == ctx.format.date(ctx.data.seconds, "yyyy-MM-dd") then
        day = "Today"
    elseif ctx.format.date(deadline, "yyyy-MM-dd") == ctx.format.date(ctx.data.seconds + 86400, "yyyy-MM-dd") then
        day = "Tomorrow"
    end
    local duration = if minutes >= 1440
        then string.format("%dd %dh", minutes // 1440, (minutes % 1440) // 60)
        elseif minutes >= 60 then string.format("%dh %dm", minutes // 60, minutes % 60)
        else string.format("%dm", minutes)
    local clock = ctx.format.date(deadline, "h:mm a")
    local date = ctx.format.date(deadline, "EEE, MMM d 'at' h:mm a")
    return "Resets in " .. duration,
        if clock then day .. ", " .. clock else nil,
        if date then "This quota refreshes on " .. date .. " (local time)" else nil
end

local function quotaTile(ctx: Context, title: string, window: Window?): Element
    if not window then
        return tile(title, donut(0, MUTED, "—"), "No reading", "Reset time unknown", MUTED, nil, nil)
    end
    local blocked = exhausted(window)
    local color = if blocked then "orange" elseif window.remaining <= 20 then "yellow" else "green"
    local percent = if blocked then "0%" else string.gsub(remaining(ctx, window), " left$", "")
    local reset, wallTime, help = resetLabel(ctx, window.resetAt)
    return tile(
        window.label,
        donut(if blocked then 0 else window.remaining / 100, color, percent),
        if blocked then "Limit reached" else "Remaining",
        reset,
        color,
        help,
        wallTime
    )
end

local function creditsTile(ctx: Context, data: Snapshot?): Element
    local credits = if data and type(data.credits) == "table" then data.credits else nil
    local cap = if data and type(data.capReached) == "boolean" then data.capReached else nil
    local usable = credits ~= nil and credits.balance > 0 and not credits.limited and cap ~= true
    local blocked = cap == true or (credits ~= nil and not usable)
    local color = if blocked then "orange" elseif usable then "green" else MUTED
    local balance = if credits then "$" .. ctx.format.number(credits.balance, 2) else "Not reported"
    return tile(
        "Credits",
        donut(if usable then 1 else 0, color, if usable then "✓" elseif blocked then "!" else "—"),
        balance,
        if cap == true
            then "Spend cap reached"
            elseif cap == false then "Spend cap open"
            elseif blocked then "Unavailable"
            elseif usable then "Available"
            else "Balance unknown",
        color,
        "Credits status, not a percentage. Spend cap: "
            .. (if cap == nil then "not reported" elseif cap then "reached" else "not reached"),
        nil
    )
end

local function quota(ctx: Context, data: Snapshot?): Element
    return look.group({
        w = WIDTH,
        gap = 10,
        center = false,
        look.text({ text = "Rate limits & credits", size = 12, weight = "semibold" }),
        ui.row({
            w = INNER,
            gap = 8,
            quotaTile(ctx, "5-Hour", if data then data.windows[1] else nil),
            quotaTile(ctx, "Weekly", if data then data.windows[2] else nil),
            creditsTile(ctx, data),
        }),
        note("At each reset, that window’s quota replenishes. Times are local."),
    })
end

local function stats(ctx: Context, data: Snapshot?): Element
    local function count(value: number?): string
        return if type(value) == "number" then ctx.format.number(value, 0) else "—"
    end
    local props: Props = {
        w = WIDTH,
        gap = 7,
        center = false,
        look.text({ text = "Local Pi usage", size = 12, weight = "semibold" }),
        pair("Active days", count(if data then data.activeDays else nil)),
        pair("Sessions", count(if data then data.totalSessions else nil)),
        ui.box({ w = INNER, h = 1, fill = TRACK }),
        note("Tokens by model · includes cache reads and writes"),
    }
    if data and #data.models > 0 then
        local top = data.models[1].tokens
        for _, model in data.models do
            table.insert(
                props,
                ui.column({
                    w = INNER,
                    gap = 3,
                    center = false,
                    help = model.name,
                    pair(model.name, count(model.tokens)),
                    meter(model.tokens / top, "blue"),
                })
            )
        end
        if data.modelCount > #data.models then
            table.insert(props, note(string.format("Top %d of %d models", #data.models, data.modelCount)))
        end
    else
        table.insert(props, note(if data then "No model activity recorded." else "No usage stats yet."))
    end
    return look.group(props)
end

function popout(ctx: Context): Element
    local data = snapshot(ctx)
    local label, tint = quotaStatus(data)
    local phase = ctx.select("vars", "agent-usage.phase")
    local time = if data then ctx.format.date(data.updatedAt, "MMM d h:mm:ss a") else nil
    local footer = if phase == "loading"
        then "Refreshing…"
        elseif phase == "failed" then "Refresh failed · will retry shortly"
        elseif phase == "cache-failed" then "Updated · could not save local cache"
        elseif time then "Last updated " .. time
        else "Waiting for first snapshot…"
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
                fill = "blue/0.18",
                ui.path({ w = 23, h = 23, viewBox = { 0, 0, 24, 24 }, d = CODEX_MARK, fill = "blue" }),
            }),
            ui.column({
                gap = 1,
                center = false,
                grow = 1,
                look.text({ text = "Codex", size = 16, weight = "bold" }),
                note("OpenAI · openai-codex"),
            }),
            ui.row({ pad = 5, radius = 5, fill = "foreground/0.07", note(label, tint) }),
        }),
        quota(ctx, data),
        stats(ctx, data),
        ui.row({
            w = WIDTH,
            gap = 8,
            ui.column({
                gap = 2,
                grow = 1,
                center = false,
                note(footer, if phase == "failed" or phase == "cache-failed" then "yellow" else nil),
                if time and (phase == "failed" or phase == "loading")
                    then note("Showing last good snapshot · " .. time)
                    else ui.box({ w = 0, h = 0 }),
            }),
            ui.row({
                pad = 5,
                radius = 5,
                hover = look.hover,
                onClick = refresh,
                help = "Refresh Codex usage",
                ui.symbol({ name = "arrow.clockwise", w = 13, h = 13, color = MUTED }),
            }),
        }),
    })
end
