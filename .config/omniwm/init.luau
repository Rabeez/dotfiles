--!strict
-- settings.luau holds the options shared with OmniWM's Settings window.
require("./config/keybindings")(omniwm)
require("./config/fullscreen-indicator")(omniwm)
require("./config/system-menus")(omniwm)
require("./config/keepbusy")(omniwm)
require("./config/settings-placement")(omniwm)
require("./config/agent-usage")(omniwm)
require("./config/local-weather")(omniwm)
require("./config/stats-snapshot")(omniwm)

omniwm.command("Edit World Clock Locations", function()
    omniwm.launch({
        "/bin/sh",
        "-c",
        [[file="$HOME/dotfiles/.config/omniwm/shell/widgets/analog-world-clock/locations.luau"; /usr/bin/open "$file" 2>/dev/null || exec /usr/bin/open -t "$file"]],
    })
end, { fromWidgets = true })

local clockHelper = 'exec /bin/sh "$HOME/.config/omniwm/shell/widgets/analog-world-clock/fetch_global_time.sh"'
local resolvingClocks = false
omniwm.timer({ afterSeconds = 1 }, function()
    omniwm.launch({ "/bin/sh", "-c", clockHelper .. " --cached" }, function(result)
        if result.status == "exited" and result.code == 0 and not result.stdoutTruncated then
            omniwm.dispatch("shell", "set", "world-clock.cached", result.stdout)
        end
    end)
end)
omniwm.command("Resolve World Clock Locations", function()
    if resolvingClocks then
        return
    end
    resolvingClocks = true
    omniwm.dispatch("shell", "trigger", "analog-world-clock", "locations-loading", nil)
    omniwm.launch({ "/bin/sh", "-c", clockHelper .. " --manifest" }, function(result)
        resolvingClocks = false
        if result.status == "exited" and result.code == 0 and not result.stdoutTruncated then
            omniwm.dispatch("shell", "trigger", "analog-world-clock", "locations-resolved", result.stdout)
        else
            omniwm.dispatch("shell", "trigger", "analog-world-clock", "locations-failed", nil)
        end
    end)
end, { fromWidgets = true })
