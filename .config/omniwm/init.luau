--!strict
-- settings.luau holds the options shared with OmniWM's Settings window.
require("./config/keybindings")(omniwm)
require("./config/fullscreen-indicator")(omniwm)
require("./config/system-menus")(omniwm)
require("./config/keepbusy")(omniwm)
require("./config/settings-placement")(omniwm)
