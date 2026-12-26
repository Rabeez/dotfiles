--!strict
return {
    title = "Stats Sampler",
    icon = "cpu",
    views = { "bar" },
    capabilities = { provider = true, purpose = "Read local process and GPU counters for the Compact Stats popup." },
    provider = { command = { "stats-provider.py" } },
}
