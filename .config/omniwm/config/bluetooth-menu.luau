--!strict

-- macOS 27 hosts the native Bluetooth status item in MenuBarAgent.
-- Match its accessibility identifier, not its localized name or screen position.
local pressBluetooth = [[
tell application "System Events"
    tell application process "MenuBarAgent"
        set extras to value of attribute "AXExtrasMenuBar"
        repeat with itemGroup in UI elements of extras
            repeat with extraItem in UI elements of itemGroup
                if value of attribute "AXIdentifier" of extraItem is "com.apple.menuextra.bluetooth" then
                    perform action "AXPress" of extraItem
                    return
                end if
            end repeat
        end repeat
    end tell
end tell
error "Native Bluetooth menu extra not found"
]]

return function(wm: typeof(omniwm))
    wm.command("Open Bluetooth Menu", function()
        wm.launch({ "/usr/bin/osascript", "-e", pressBluetooth }, function(result)
            if result.status ~= "exited" or result.code ~= 0 then
                wm.launch({ "/usr/bin/open", "x-apple.systempreferences:com.apple.BluetoothSettings" })
            end
        end)
    end, { fromWidgets = true })
end
