--!strict

-- A component view owns the provider, while the ordinary Compact Stats slot owns
-- the anchor and popout. The sampler itself has no visible slot or hit target.
local function bar(_ctx: Context): Element
    return ui.box({ w = 0, h = 0 })
end

return { views = { bar = bar } }
