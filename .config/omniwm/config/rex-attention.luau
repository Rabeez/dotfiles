--!strict
return function(wm: typeof(omniwm))
    local reads: ConfigReadOptions = { reads = { "windows" } }
    local rexBundle = "com.superlogical.rex"
    local attention: { [number]: boolean } = {}
    local request = 0
    local applied = 0
    local last: string? = nil

    local function publish(snapshot: ConfigLookups)
        if not snapshot.windows or (snapshot.truncated and snapshot.truncated.windows) then
            return
        end
        local workspaces: { [string]: boolean } = {}
        for _, window in snapshot.windows do
            if window.bundleId == rexBundle and window.pid and attention[window.pid] and not window.scratchpad then
                workspaces[window.workspace] = true
            end
        end
        local names: { string } = {}
        for name in workspaces do
            table.insert(names, name)
        end
        table.sort(names)
        local value = table.concat(names, ",")
        if value ~= last then
            last = value
            wm.dispatch("shell", "set", "rex-attention-workspaces", value)
        end
    end

    local function refresh(snapshot: ConfigLookups)
        if not snapshot.windows or (snapshot.truncated and snapshot.truncated.windows) then
            return
        end
        request += 1
        local current = request
        for _, window in snapshot.windows do
            if window.bundleId == rexBundle then
                -- Use the bundled CLI: OmniWM does not inherit the interactive PATH.
                wm.launch({
                    "/bin/sh",
                    "-c",
                    [[exec "$HOME/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex" --autostart=false --timeout=1s do -e 'return dofile(os.getenv("HOME") .. "/.config/rex/workspaces.lua").attention_pids()' --json]],
                }, function(result, context)
                    -- Overview can refuse a launch without invoking its callback.
                    -- Keep polling and ignore results older than the latest applied snapshot.
                    if current <= applied then
                        return
                    end
                    applied = current
                    attention = {}
                    if result.status == "exited" and result.code == 0 and not result.stdoutTruncated then
                        local value = string.match(result.stdout, '^%s*"([%d,]*)"%s*$') or ""
                        for pid in string.gmatch(value, "%d+") do
                            attention[tonumber(pid) :: number] = true
                        end
                    end
                    publish(context)
                end, reads)
                return
            end
        end
        applied = current
        attention = {}
        publish(snapshot)
    end

    wm.on("config.reloaded", refresh, reads)
    wm.on("layout.changed", publish, reads)
    wm.timer({ everySeconds = 4 }, refresh, reads)
end
