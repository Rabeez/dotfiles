--!strict

function render(_ctx: Context): Element
    -- Leave extra room for the macOS recording and microphone indicators.
    return ui.box({ w = 9, h = 1 })
end
