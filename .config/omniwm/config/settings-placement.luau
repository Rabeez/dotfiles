--!strict

local function isSettings(window: ConfigWindowRow): boolean
    if not window.floating or window.scratchpad or not window.title then
        return false
    end
    local title = string.lower(window.title)
    for _, label in { "settings", "preferences" } do
        if title == label or string.match(title, "%s" .. label .. "$") then
            return true
        end
        for _, separator in { "-", "–", "—", ":" } do
            if
                string.match(title, "^" .. label .. "%s+" .. (if separator == "-" then "%-" else separator) .. "%s*%S")
            then
                return true
            end
        end
    end
    return false
end

return function(wm: typeof(omniwm))
    local originId: string? = nil
    local handledId: string? = nil

    wm.on("window.active", function(event: ConfigWindowEvent)
        local id = event.id
        if not id or not event.windows then
            return
        end
        local current: ConfigWindowRow? = nil
        local origin: ConfigWindowRow? = nil
        for _, window in event.windows do
            if window.id == id then
                current = window
            end
            if window.id == originId then
                origin = window
            end
        end
        if not current then
            return
        end
        if not isSettings(current) then
            originId = id
            handledId = nil
            return
        end
        -- OmniWM reuses its hosted Settings window. Other apps must have
        -- been focused immediately before their preferences took focus.
        local hosted = current.bundleId == "com.barut.OmniWM" and current.title == "OmniWM Settings"
        if not origin then
            return
        end
        local workspace = origin.workspace
        if
            handledId == id
            or origin.visible == false
            or origin.minimized
            or not (hosted or (current.bundleId ~= nil and current.bundleId == origin.bundleId))
            or workspace == current.workspace
        then
            return
        end
        handledId = id
        wm.dispatch("window", "move-to-workspace", id, workspace)
        wm.dispatch("window", "focus", id)
    end, { reads = { "windows" } })
end
