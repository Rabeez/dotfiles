--!strict
local routing = require("../settings").routing

return function(wm: typeof(omniwm))
    local bind, cmd = wm.keymap.set, wm.cmd
    local directions: { [string]: "left" | "down" | "up" | "right" } = {
        H = "left",
        J = "down",
        K = "up",
        L = "right",
    }

    for key, direction in directions do
        bind("Control+Option+" .. key, cmd.focus(direction))
        -- Move the BSP tile rather than grouping a singleton into a tab.
        bind("Control+Shift+" .. key, cmd.moveColumn(direction))
    end

    for workspace = 1, 9 do
        bind("Control+" .. workspace, cmd.switchWorkspace("anywhere", workspace))
        bind("Control+Shift+" .. workspace, cmd.moveToWorkspace(workspace))
    end

    bind("Control+Slash", cmd.toggleSplit())
    bind("Control+Comma", cmd.swapSplit())
    bind("Control+Shift+Minus", cmd.resizeFocused("shrink"))
    bind("Control+Shift+Equal", cmd.resizeFocused("grow"))
    bind("Control+Shift+F", cmd.toggleFullscreen())
    bind("Control+Option+Z", cmd.toggleFullscreen())
    -- Clear the top strip when macOS draws the revealed menu without a background.
    bind("Control+Option+B", cmd.toggleWorkspaceBar())
    bind("Control+Tab", cmd.switchWorkspace("back-and-forth"))

    -- Use OmniWM's configured grid before falling back to physical display positions.
    bind("Control+Shift+Tab", function(ctx: ConfigContext)
        local monitors, workspace = ctx.monitors, ctx.workspace
        if not workspace or not monitors or #monitors ~= 2 or (ctx.truncated and ctx.truncated.monitors) then
            return
        end
        local first, second = monitors[1], monitors[2]
        if not first.current and not second.current then
            return
        end
        local current = if first.current then first else second
        local other = if first.current then second else first
        if routing and routing.mode == "custom" and routing.arrangements and current.uuid and other.uuid then
            for _, arrangement in routing.arrangements do
                local source, target = nil, nil
                for _, monitor in arrangement.monitors do
                    if monitor.monitorDisplayUUID == current.uuid then
                        source = monitor
                    end
                    if monitor.monitorDisplayUUID == other.uuid then
                        target = monitor
                    end
                end
                if source and target then
                    local dc = target.gridColumn - source.gridColumn
                    local dr = target.gridRow - source.gridRow
                    local direction = if math.abs(dc) >= math.abs(dr)
                        then (if dc < 0 then "left" else "right")
                        else (if dr < 0 then "up" else "down")
                    wm.dispatch("workspace", "move-to-monitor", workspace, direction, { force = true })
                    return
                end
            end
        end
        local from, to = current.frame, other.frame
        if not from or not to then
            return
        end
        local dx = (to.x + to.width / 2) - (from.x + from.width / 2)
        local dy = (to.y + to.height / 2) - (from.y + from.height / 2)
        local direction = if math.abs(dx) >= math.abs(dy)
            then (if dx < 0 then "left" else "right")
            else (if dy < 0 then "up" else "down")
        wm.dispatch("workspace", "move-to-monitor", workspace, direction, { force = true })
    end, { reads = { "monitors", "frames" } })

    local service = { mode = "service" }
    bind("Control+Shift+Semicolon", wm.keymap.mode("service", { oneShot = true }))
    -- Escape exits the mode; saving a config file already reloads it.
    bind("R", cmd.balanceSizes(), service)
    bind("F", cmd.toggleFocusedWindowFloating(), service)
    bind("Delete", function(ctx: ConfigContext)
        local windows, focused = ctx.workspaceWindows, ctx.windowId
        if not windows or not focused or (ctx.truncated and ctx.truncated.workspaceWindows) then
            return
        end
        -- Don't close anything unless the focused window belongs to this workspace.
        local found = false
        for _, window in windows do
            if window.id == focused then
                found = true
                break
            end
        end
        if not found then
            return
        end
        for _, window in windows do
            if window.id ~= focused and not window.scratchpad then
                wm.dispatch("window", "close", window.id)
            end
        end
    end, { mode = "service", reads = { "workspaceWindows", "details" } })
end
