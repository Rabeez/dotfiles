-- Invoked by the local observer through `rex do`, not loaded from init.lua.
local recency = dofile(os.getenv("HOME") .. "/.config/rex/session-recency.lua")
if rex.args.selected then
  local result, err = rex.call("session.list", {})
  if not result then error(err, 0) end
  for _, session in ipairs(result.sessions or {}) do
    if session.session_id == rex.args.selected then
      recency.observed(rex.args.selected, rex.args.at)
      break
    end
  end
else
  rex.on("session_destroyed", function(_, event)
    recency.closed(event.session_id)
  end)
end
