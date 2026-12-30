--!strict
return function(wm: typeof(omniwm))
    local helper = 'exec /usr/bin/python3 "$HOME/.config/omniwm/shell/widgets/agent-usage/fetch.py"'
    local running = false
    local requested = false
    local fresh = false
    local function publish(key: string, value: string)
        wm.dispatch("shell", "set", "agent-usage." .. key, value)
    end

    local function refresh()
        if running then
            return
        end
        running = true
        requested = true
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

    wm.command("Refresh Agent Usage", refresh, { fromWidgets = true })
    wm.timer({ everySeconds = 30 }, refresh)
    wm.timer({ afterSeconds = 1 }, function()
        wm.launch({ "/bin/sh", "-c", helper .. " --cached" }, function(result)
            -- A click may already have started or completed a newer request.
            if not fresh and result.status == "exited" and result.code == 0 and not result.stdoutTruncated then
                publish("snapshot", result.stdout)
            end
            if not requested then
                refresh()
            end
        end)
    end)
end
