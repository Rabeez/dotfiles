local M = {}
local pi = require("pi_workbench.pi")
local store = require("pi_workbench.store")

-- Use the same restricted RPC profile as a request. Discovery and set_model
-- are local capability/auth checks; they never submit a provider prompt.
---@param opts PiWorkbenchConfig
---@param model PiModel?
---@param cb fun(reply: PiWorkbenchReply)
---@param discovery_only? boolean
function M.probe(opts, model, cb, discovery_only)
  local complete = false
  local timeout = assert(vim.uv.new_timer())
  local stop = pi.run({
    root = vim.uv.fs_realpath(vim.fn.stdpath("state")) or assert(vim.uv.fs_realpath(vim.fn.getcwd())),
    id = store.id(),
    bin = opts.pi,
    discover = true,
    discovery_only = discovery_only,
    model = model,
    max_output_bytes = opts.max_output_bytes,
  }, {
    on_state = function()
      return true
    end,
    on_exit = function() end,
    phase = function() end,
    done = function(reply)
      if complete then
        return
      end
      complete = true
      timeout:stop()
      timeout:close()
      cb(reply)
    end,
  })
  if not complete then
    timeout:start(
      7000,
      0,
      vim.schedule_wrap(function()
        if complete then
          return
        end
        complete = true
        timeout:stop()
        timeout:close()
        stop("Pi model/auth check timed out")
        cb({ error = "Pi model/auth check timed out" })
      end)
    )
  end
end

return M
