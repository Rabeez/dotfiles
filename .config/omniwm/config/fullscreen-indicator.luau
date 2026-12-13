--!strict
return function(wm: typeof(omniwm))
    local last: string? = nil
    local function publish(snapshot: ConfigLookups)
        if not snapshot.windows or (snapshot.truncated and snapshot.truncated.windows) then
            return
        end
        local fullscreen: { [string]: boolean } = {}
        for _, window in snapshot.windows do
            if window.fullscreen then
                fullscreen[window.workspace] = true
            end
        end
        local names: { string } = {}
        for name in fullscreen do
            table.insert(names, name)
        end
        table.sort(names)
        local value = table.concat(names, ",")
        if value ~= last then
            last = value
            wm.dispatch("shell", "set", "fullscreen-workspaces", value)
        end
    end

    local reads: ConfigReadOptions = { reads = { "windows" } }
    wm.on("config.reloaded", publish, reads)
    wm.on("layout.changed", publish, reads)
    wm.on("window.fullscreen", publish, { reads = { "windows" } })
end
