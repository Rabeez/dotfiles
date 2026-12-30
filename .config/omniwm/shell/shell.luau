return {
    profiles = {
        default = {
            theme = "catppuccin-wallpaper",
            workspaceBar = {
                -- Wallpaper background, synchronized by the global theme switcher.
                barFill = "background",
                -- Keep the native menu above this panel when it reveals.
                position = "overlappingMenuBar",
                height = 32,
                fullWidth = true,
                notchMode = "off",
                reserveLayoutSpace = true,
                windowLevel = "normal",
                showAccentHighlights = true,
                hoverPreviewsEnabled = false,
                hideInNativeFullscreen = true,
                inactiveIconOpacity = 0.5,
                backgroundOpacity = 1,
                showItemBackgrounds = false,
                solidBlackBackground = false,
            },
            hiddenBar = {
                enabled = true,
            },
            center = { "compact-stats-sampler" },
            leading = {
                "edge-spacer",
                "apple-menu",
                "workspace-indices",
                "workspace-divider",
                "app-menu",
            },
            trailing = {
                "hidden-apps-button",
                "status-indicator",
                "brew-outdated",
                "agent-usage",
                "analog-world-clock",
                "compact-stats",
                "bluetooth",
                "volume-wifi",
                "battery-details",
                "local-weather",
                "clock",
                "privacy-edge-spacer",
            },
            widgets = {
                clock = {
                    icon = false,
                },
                ["battery-details"] = {
                    percent = "inside",
                },
            },
        },
    },
}
