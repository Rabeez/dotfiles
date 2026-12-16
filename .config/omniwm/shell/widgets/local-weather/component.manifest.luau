--!strict
return {
    views = { "bar" },
    capabilities = { provider = true },
    provider = { command = { "weather-provider.py" } },
}
