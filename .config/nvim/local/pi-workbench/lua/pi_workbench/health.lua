local M = {}

function M.check()
  local health = vim.health
  local workbench = require("pi_workbench")
  local opts = workbench.configuration()
  local readiness = workbench.readiness()
  health.start("Pi Workbench")
  if vim.fn.has("nvim-0.11") == 1 then
    health.ok("Neovim ≥ 0.11")
  else
    health.error("Neovim 0.11+ is required")
  end
  if vim.fn.executable(opts.pi) == 1 then
    local ok, result = pcall(function()
      return vim.system({ opts.pi, "--version" }, { text = true }):wait(3000)
    end)
    if ok and result.code == 0 and vim.trim(result.stdout or "") == "1.6.1" then
      health.ok("Pi 1.6.1 (verified protocol)")
    elseif ok and result.code == 0 then
      health.warn("Pi version " .. vim.trim(result.stdout or "") .. "; RPC was tested with 1.6.1")
    else
      health.error("Could not query Pi version")
    end
  else
    health.error("Pi is not executable: " .. opts.pi)
  end
  if readiness.state == "failed" then
    health.error(readiness.error or "Pi check failed")
  elseif readiness.state == "ready" and readiness.actual then
    health.ok("Pi reports available: " .. readiness.actual.provider .. "/" .. readiness.actual.id)
  else
    health.info("Model readiness: " .. readiness.state)
  end
  health.info("Editor uses Pi RPC with tools, MCP, extensions, and automatic context disabled")
  health.info("State: " .. opts.state_dir)
  if vim.fn.executable(opts.rex) == 1 then
    health.ok("Rex executable found")
  else
    health.info("Rex unavailable (optional handoff)")
  end
  if package.loaded.snacks then
    health.ok("Snacks pickers available")
  elseif vim.fn.executable("rg") == 1 then
    health.info("Attachment lookup uses ripgrep and vim.ui.select")
  else
    health.warn("Install Snacks with fd/rg, or ripgrep, for attachment lookup")
  end
end

return M
