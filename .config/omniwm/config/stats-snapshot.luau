--!strict
return function(wm: typeof(omniwm))
    local running = false
    wm.command("Sample OmniShell Stats", function()
        if running then
            return
        end
        running = true
        wm.dispatch("shell", "set", "compact-stats.phase", "sampling")
        local helper =
            'exec /usr/bin/python3 "${XDG_CONFIG_HOME:-$HOME/.config}/omniwm/shell/widgets/compact-stats-sampler/stats-provider.py"'
        wm.launch({ "/bin/sh", "-c", helper }, function(result)
            running = false
            if
                result.status == "exited"
                and result.code == 0
                and not result.stdoutTruncated
                and result.stdout ~= ""
            then
                wm.dispatch("shell", "set", "compact-stats.sample", result.stdout)
                wm.dispatch("shell", "set", "compact-stats.phase", "ready")
            else
                wm.dispatch("shell", "set", "compact-stats.phase", "failed")
            end
        end)
    end, { fromWidgets = true })
end
