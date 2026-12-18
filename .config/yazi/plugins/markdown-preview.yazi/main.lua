-- Image preview adapted from https://mddog.dev/docs/yazi/.
local M = {}

local function in_tmux()
  local tmux = os.getenv("TMUX")
  return tmux ~= nil and tmux ~= ""
end

local function theme()
  local home = os.getenv("HOME")
  local state = home and io.open(home .. "/.local/state/theme-mode", "r")
  if state then
    local mode = state:read("*l")
    state:close()
    if mode == "light" or mode == "dark" then
      return mode
    end
  end
  return rt.term.light() and "light" or "dark"
end

local function fail(job, message)
  local text = ui.Text(message)
  text:area(job.area)
  text:wrap(ui.Wrap.YES)
  ya.preview_widget(job, text)
end

function M:peek(job)
  if in_tmux() then
    return require("piper"):peek(job)
  end

  local cache = ya.file_cache(job)
  if not cache or job.area.w == 0 or job.area.h == 0 then
    return
  end
  -- mdd renders the entire requested width, including margins. In fullscreen,
  -- that can exceed Yazi's image limit and shrink the text along with the PNG.
  local cols = math.min(job.area.w, 100)
  local mode = theme()
  cache = Url(string.format("%s-mdd-%s-%dx%d-%d.png", tostring(cache), mode, cols, job.area.h, job.skip))
  if not fs.cha(cache) then
    local output, err = Command("mdd"):arg({
      "--render",
      tostring(cache),
      "--cols",
      tostring(cols),
      "--rows",
      tostring(job.area.h),
      "--scroll",
      tostring(job.skip),
      "--theme",
      mode,
      "--",
      tostring(job.file.path),
    }):output()
    if not output then
      return fail(job, "Failed to start mdd: " .. tostring(err))
    elseif not output.status.success then
      return fail(job, "mdd failed: " .. output.stderr)
    end
    local scroll = tonumber(output.stdout:match("^(%d+)"))
    if scroll and scroll < job.skip then
      fs.remove("file", cache)
      return ya.emit("peek", { scroll, only_if = job.file.url, upper_bound = true })
    end
  end
  local _, err = ya.image_show(cache, job.area)
  ya.preview_widget(job, err)
end

function M:seek(job)
  if in_tmux() then
    return require("piper"):seek(job)
  end

  local hovered = cx.active.current.hovered
  if not hovered or hovered.url ~= job.file.url then
    return
  end
  local sign = job.units < 0 and -1 or 1
  local step = sign * math.max(1, math.floor(math.abs(job.units) * job.area.h / 10))
  ya.emit("peek", { math.max(0, cx.active.preview.skip + step), only_if = job.file.url })
end

return M
