--!strict
local MAX_AGE = 8

local function current(ctx: Context, key: string): unknown
    local raw = ctx.select("vars", key)
    if type(raw) ~= "string" then
        return nil
    end
    if raw ~= ctx.state.sampleRaw then
        local ok, decoded = pcall(json.decode, raw)
        ctx.state.sampleRaw = raw
        ctx.state.decodedSample = if ok then decoded else nil
    end
    local sample = ctx.state.decodedSample
    if type(sample) ~= "table" or type(sample.time) ~= "number" then
        return nil
    end
    return if math.abs(ctx.data.seconds - sample.time) <= MAX_AGE then sample else nil
end

-- An empty list is a valid sample. A missing list is not, and cannot replace it.
local function keep<T>(ctx: Context, key: string, fresh: T?): (T?, boolean)
    if fresh ~= nil then
        ctx.state[key] = fresh
        return fresh, false
    end
    local saved = ctx.state[key] :: T?
    return saved, saved ~= nil
end

return { current = current, keep = keep }
