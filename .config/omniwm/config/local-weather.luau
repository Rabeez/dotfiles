--!strict
return function(wm: typeof(omniwm))
    local helper = 'exec /usr/bin/python3 "$HOME/.config/omniwm/shell/widgets/local-weather/forecast.py"'
    local running = false
    local fresh = false
    local iconRequest = false
    local function publish(key: string, value: string)
        wm.dispatch("shell", "set", "local-weather." .. key, value)
    end

    local function refresh()
        if running then
            return
        end
        running = true
        publish("phase", "loading")
        wm.launch({ "/bin/sh", "-c", helper }, function(result)
            running = false
            if result.status == "exited" and (result.code == 0 or result.code == 2) and not result.stdoutTruncated then
                fresh = true
                publish("snapshot", result.stdout)
                publish("phase", if result.code == 2 then "cache-failed" else "ready")
            else
                publish("phase", "failed")
            end
        end)
    end

    local function refreshIcon()
        if running or iconRequest then
            return
        end
        iconRequest = true
        wm.launch({ "/bin/sh", "-c", helper .. " --icon" }, function(result)
            iconRequest = false
            if result.status == "exited" and result.code == 0 and not result.stdoutTruncated then
                publish("icon", result.stdout)
            end
        end)
    end

    wm.command("Refresh Local Weather", refresh, { fromWidgets = true })
    -- Current conditions have a 15-minute upstream cadence.
    wm.timer({ everySeconds = 15 * 60 }, refreshIcon)
    wm.timer({ afterSeconds = 1 }, function()
        wm.launch({ "/bin/sh", "-c", helper .. " --cached" }, function(result)
            -- A click may already have started or completed a newer request.
            if not fresh and result.status == "exited" and result.code == 0 and not result.stdoutTruncated then
                publish("snapshot", result.stdout)
            end
        end)
    end)
end
