--!strict

local rexPath =
    "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex"
local selectKeepBusy = [[
local match
for _, session in ipairs(rex.call("session.list").sessions) do
    if session.label == "keepbusy" then
        assert(not match, "More than one Rex session is named keepbusy")
        match = session.session_id
    end
end
assert(match, "No Rex session is named keepbusy")
rex.client.queue("session.select", { session_id = match })
]]

return function(wm: typeof(omniwm))
    wm.command("Go to KeepBusy in Rex", function()
        wm.launch({
            "/bin/sh",
            "-c",
            'exec "$HOME/$1" --autostart=false --timeout=2s do -e "$2"',
            "rex",
            rexPath,
            selectKeepBusy,
        }, function(result)
            if result.status == "exited" and result.code == 0 then
                wm.launch({ "/usr/bin/open", "-b", "com.superlogical.rex" })
            end
        end)
    end, { fromWidgets = true })
end
