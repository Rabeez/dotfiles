--!strict
return {
    views = { "bar", "popout" },
    capabilities = { provider = true },
    provider = { command = { "wifi-signal.py" } },
}
