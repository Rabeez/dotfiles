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
            center = {},
            leading = {
                "edge-spacer",
                "apple-menu",
                "workspace-indices",
                "workspace-divider",
                "keepbusy",
                "app-menu",
            },
            trailing = {
                "hidden-apps-button",
                "media",
                "compact-stats",
                "bluetooth",
                "volume-wifi",
                "battery-details",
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
