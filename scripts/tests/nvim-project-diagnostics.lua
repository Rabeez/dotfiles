-- Run from ~/dotfiles:
-- nvim --headless -u NONE -i NONE -l scripts/tests/nvim-project-diagnostics.lua
local repo = vim.fn.getcwd()
vim.opt.rtp:prepend(repo .. "/.config/nvim")
for _, plugin in ipairs({ "lualine.nvim", "trouble.nvim" }) do
	vim.opt.rtp:append(vim.fn.expand("~/.local/share/nvim/lazy/" .. plugin))
end

local scope = require("config.project_scope")
local diagnostics = require("config.project_diagnostics")
local temporary = vim.fn.tempname()
vim.fn.mkdir(temporary, "p")
local root = assert(vim.uv.fs_realpath(temporary))
local project = root .. "/project"
local other = root .. "/project-sibling"
for _, dir in ipairs({ project .. "/.git", other .. "/.git", root .. "/stdlib" }) do
	vim.fn.mkdir(dir, "p")
end
local ns = vim.api.nvim_create_namespace("test-project-diagnostics")
local ns2 = vim.api.nvim_create_namespace("test-project-diagnostics-linter")
local buffers = {}
local severity = vim.diagnostic.severity

local function buffer(path, severities, namespace)
	vim.fn.mkdir(vim.fs.dirname(path), "p")
	vim.fn.writefile({ "example" }, path)
	local buf = vim.fn.bufadd(path)
	vim.fn.bufload(buf)
	buffers[#buffers + 1] = buf
	local items = {}
	for i, level in ipairs(severities) do
		items[#items + 1] = { lnum = 0, col = 0, severity = level, message = "diagnostic " .. i }
	end
	vim.diagnostic.set(namespace or ns, buf, items)
	return buf
end

local function equal(actual, expected, message)
	assert(vim.deep_equal(actual, expected), message .. "\n" .. vim.inspect(actual))
end

local function run()
	local main = buffer(project .. "/src/main.py", { severity.ERROR, severity.INFO })
	vim.diagnostic.set(ns2, main, { { lnum = 0, col = 0, severity = severity.HINT, message = "linter hint" } })
	buffer(project .. "/src/background.py", { severity.WARN, severity.WARN, severity.HINT })
	local library = buffer(root .. "/stdlib/module.py", { severity.WARN })
	local noisy = {}
	for i = 1, 50 do
		noisy[i] = { lnum = 0, col = 0, severity = severity.WARN, message = "stdlib warning " .. i }
	end
	vim.diagnostic.set(ns, library, noisy)
	local dependency = buffer(project .. "/.pixi/envs/default/lib/module.py", { severity.ERROR })
	buffer(project .. "/.venv/lib/module.py", { severity.ERROR })
	buffer(project .. "/node_modules/library/index.js", { severity.ERROR })
	local sibling = buffer(other .. "/src/main.py", { severity.ERROR, severity.ERROR, severity.ERROR })
	local special = buffer(project .. "/debug-console", { severity.ERROR })
	vim.bo[special].buftype = "nofile"
	local unnamed = vim.api.nvim_create_buf(true, false)
	buffers[#buffers + 1] = unnamed
	vim.diagnostic.set(ns, unnamed, { { lnum = 0, col = 0, severity = severity.ERROR, message = "unnamed" } })

	local expected = { error = 1, warn = 2, info = 1, hint = 2 }
	local empty = { error = 0, warn = 0, info = 0, hint = 0 }
	vim.cmd.cd(project)
	vim.api.nvim_set_current_buf(main)
	equal(
		diagnostics.project_counts(),
		expected,
		"project background buffers must count, external/dependencies must not"
	)
	equal(diagnostics.buffer_counts(), { error = 1, warn = 0, info = 1, hint = 1 }, "current project file count")

	vim.api.nvim_set_current_buf(library)
	equal(diagnostics.project_counts(), expected, "gd into stdlib must not change project scope")
	equal(diagnostics.buffer_counts(), empty, "stdlib must not pollute the file counter either")
	assert(#vim.diagnostic.get(library) == 50, "filtering must not destroy stdlib diagnostics")
	vim.api.nvim_set_current_buf(dependency)
	equal(diagnostics.buffer_counts(), empty, "dependency file counter")
	equal(diagnostics.project_counts(), expected, "dependency navigation must not change project scope")

	-- Resolve aliases before deciding membership, including aliases into a
	-- dependency inside this same project (not merely external dependencies).
	local alias = project .. "/src/aliased-dependency.py"
	assert(vim.uv.fs_symlink(project .. "/.pixi/envs/default/lib/module.py", alias))
	assert(not scope.contains(alias, project), "symlink into .pixi must stay excluded")
	assert(vim.uv.fs_symlink(root .. "/stdlib/module.py", project .. "/src/aliased-stdlib.py"))
	assert(not scope.contains(project .. "/src/aliased-stdlib.py", project))
	assert(not scope.contains(other .. "/src/main.py", project), "sibling path prefix must not match")
	assert(not scope.contains("zipfile://stdlib.zip/module.py", project), "virtual library URIs aren't project files")
	assert(scope.contains(project .. "/src/not-yet-saved.py", project), "new named project buffers remain eligible")

	-- Load the actual lualine configuration with only UI dependencies stubbed.
	local configured
	vim.g.harpoon_max_files = 0
	package.loaded["catppuccin"] = { flavour = "mocha" }
	package.loaded["catppuccin.palettes"] = {
		get_palette = function()
			return { yellow = "#ffff00" }
		end,
	}
	package.loaded["noice"] =
		{ api = { status = { mode = {
			get = function() end,
			has = function()
				return false
			end,
		} } } }
	package.loaded["lazy.status"] = {
		updates = function() end,
		has_updates = function()
			return false
		end,
	}
	package.loaded["lualine"] = {
		setup = function(opts)
			configured = opts
		end,
	}
	for _, spec in ipairs(dofile(repo .. "/.config/nvim/lua/plugins/visuals.lua")) do
		if spec[1] == "nvim-lualine/lualine.nvim" then
			spec.config()
		end
	end
	assert(configured, "actual lualine config was not loaded")
	local file_counter = configured.sections.lualine_c[1]
	local project_counter = configured.sections.lualine_c[2]
	assert(file_counter.sources[1] == diagnostics.buffer_counts)
	assert(project_counter.sources[1] == diagnostics.project_counts, "do not restore the unfiltered workspace source")
	local sources = require("lualine.components.diagnostics.sources")
	equal(sources.get_diagnostics(project_counter.sources)[1], expected, "actual lualine source adapter")
	equal(sources.get_diagnostics(file_counter.sources)[1], empty, "current dependency via actual source adapter")

	-- Exercise Trouble's real config merge and filtering engine. In particular,
	-- filter.buf=0 must ADD a buffer filter, not replace the project predicate.
	local trouble_options
	for _, spec in ipairs(dofile(repo .. "/.config/nvim/lua/plugins/lsp.lua")) do
		if spec[1] == "folke/trouble.nvim" then
			trouble_options = spec.opts
		end
	end
	assert(trouble_options)
	assert(
		vim.tbl_contains(trouble_options.modes.diagnostics.events, "DirChanged"),
		"Trouble must refresh after cwd changes"
	)
	local config = require("trouble.config")
	config.setup(trouble_options)
	local filter = require("trouble.filter")
	local items = {}
	for _, diagnostic in ipairs(vim.diagnostic.get()) do
		items[#items + 1] = {
			filename = vim.api.nvim_buf_get_name(diagnostic.bufnr),
			buf = diagnostic.bufnr,
			severity = diagnostic.severity,
		}
	end
	local function trouble_items(buf, current_only)
		local opts = config.get({ mode = "diagnostics", filter = current_only and { buf = 0 } or nil })
		assert(
			opts.filter.project_scope == true and type(opts.filters.project_scope) == "function",
			"project predicate lost during Trouble config merge"
		)
		return filter.filter(items, opts.filter, { opts = opts, main = { filename = vim.api.nvim_buf_get_name(buf) } })
	end
	assert(#trouble_items(main, false) == 6, "project Trouble list")
	assert(#trouble_items(main, true) == 3, "current project buffer Trouble list")
	assert(#trouble_items(library, true) == 0, "filter.buf=0 must not bypass project filtering for stdlib")
	assert(#trouble_items(dependency, true) == 0, "filter.buf=0 must not bypass dependency filtering")

	local clicked = {}
	vim.api.nvim_create_user_command("Trouble", function(command)
		clicked[#clicked + 1] = command.args
	end, { nargs = "*" })
	file_counter.on_click()
	project_counter.on_click()
	equal(clicked, { "diagnostics filter.buf=0", "diagnostics" }, "statusline clicks")

	-- Cwd changes must immediately select the new project, not cached buffer
	-- roots from a previous project or the stdlib file under the cursor.
	vim.cmd.cd(other)
	equal(diagnostics.project_counts(), { error = 3, warn = 0, info = 0, hint = 0 }, "project cwd switch")
	assert(#trouble_items(sibling, false) == 3, "Trouble project cwd switch")
	vim.cmd.lcd(project)
	equal(diagnostics.project_counts(), expected, "window-local cwd")
	vim.cmd.cd(project)
	vim.cmd.tcd(other)
	equal(diagnostics.project_counts(), { error = 3, warn = 0, info = 0, hint = 0 }, "tab-local cwd")
	assert(#vim.diagnostic.get(library) == 50, "raw diagnostics must remain intact")
	print(
		"PASS: project/current-file lualine counts, Trouble clicks/filter merge, stdlib/dependency isolation, cwd changes"
	)
end

local ok, err = xpcall(run, debug.traceback)
vim.cmd.cd(repo)
for _, buf in ipairs(buffers) do
	pcall(vim.api.nvim_buf_delete, buf, { force = true })
end
vim.fn.delete(root, "rf")
if not ok then
	error(err)
end
