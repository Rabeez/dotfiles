--!strict
return {
    views = { "bar" },
    capabilities = { provider = true },
    provider = { command = { "keepbusy-status.py" } },
}
