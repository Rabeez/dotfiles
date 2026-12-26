--!strict

-- macOS 27 hosts native system status items in MenuBarAgent.
-- Match its accessibility identifier, not its localized name or screen position.
local pressMenuExtra = [[
on run argv
set identifier to item 1 of argv
tell application "System Events"
    tell application process "MenuBarAgent"
        set extras to value of attribute "AXExtrasMenuBar"
        repeat with itemGroup in UI elements of extras
            repeat with extraItem in UI elements of itemGroup
                if value of attribute "AXIdentifier" of extraItem is identifier then
                    perform action "AXPress" of extraItem
                    return
                end if
            end repeat
        end repeat
    end tell
end tell
error "Native menu extra not found: " & identifier
end run
]]

-- Karabiner's status item is owned by a helper, while Control Center tracks visibility
-- under the Settings app. Press the helper's actual AX item without changing visibility.
local pressAppExtra = [[
on run argv
set bundleID to item 1 of argv
tell application "System Events"
    set owner to first application process whose bundle identifier is bundleID
    set extras to value of attribute "AXExtrasMenuBar" of owner
    set statusItems to every UI element of extras
    if (count of statusItems) is not 1 then error "Expected exactly one status item for " & bundleID
    perform action "AXPress" of item 1 of statusItems
end tell
end run
]]

return function(wm: typeof(omniwm))
    local function register(name: string, extra: string)
        wm.command(name, function()
            wm.launch({ "/usr/bin/osascript", "-e", pressMenuExtra, "com.apple.menuextra." .. extra })
        end, { fromWidgets = true })
    end
    register("Open Bluetooth Menu", "bluetooth")
    register("Open Wi-Fi Menu", "wifi")
    register("Open Sound Menu", "sound")
    local function registerApp(name: string, bundleID: string)
        wm.command(name, function()
            wm.launch({ "/usr/bin/osascript", "-e", pressAppExtra, bundleID })
        end, { fromWidgets = true })
    end
    registerApp("Open Karabiner Menu", "org.pqrs.Karabiner-Console-User-Server")

    -- Standard presentation follows the concealed icon off-screen. BetterDisplay
    -- must use Sidebar presentation with its CLI integration enabled.
    wm.command("Open BetterDisplay Menu", function()
        wm.launch({ "/Applications/BetterDisplay.app/Contents/MacOS/BetterDisplay", "set", "-appMenu=on" })
    end, { fromWidgets = true })
end
