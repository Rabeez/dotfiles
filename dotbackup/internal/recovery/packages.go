package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

var packageName = regexp.MustCompile(`^(?:@[a-zA-Z0-9][a-zA-Z0-9._-]*/)?[a-zA-Z0-9][a-zA-Z0-9._/-]*$`)

func validPackage(s string) bool {
	if !packageName.MatchString(s) {
		return false
	}
	for _, p := range strings.Split(s, "/") {
		if p == "" || p == "." || p == ".." || strings.HasPrefix(p, "-") {
			return false
		}
	}
	return true
}
func manifestPackages(raw []byte) ([]string, error) {
	var result []string
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if !validPackage(line) {
			return nil, errors.New("invalid package entry")
		}
		result = append(result, line)
	}
	slices.Sort(result)
	return slices.Compact(result), nil
}
func nodeDependencies(raw []byte) ([]string, error) {
	type deps struct {
		Error                                               json.RawMessage
		Dependencies, DevDependencies, OptionalDependencies map[string]json.RawMessage
	}
	var root []deps
	switch raw := strings.TrimSpace(string(raw)); {
	case strings.HasPrefix(raw, "["):
		if json.Unmarshal([]byte(raw), &root) != nil {
			return nil, errors.New("invalid global package inventory")
		}
	case strings.HasPrefix(raw, "{"):
		var single deps
		if json.Unmarshal([]byte(raw), &single) != nil {
			return nil, errors.New("invalid global package inventory")
		}
		root = []deps{single}
	default:
		return nil, errors.New("invalid global package inventory")
	}
	var result []string
	for _, d := range root {
		if len(d.Error) > 0 && string(d.Error) != "null" {
			return nil, errors.New("package manager reported an inventory error")
		}
		for _, ls := range []map[string]json.RawMessage{d.Dependencies, d.DevDependencies, d.OptionalDependencies} {
			for name := range ls {
				if !validPackage(name) {
					return nil, errors.New("invalid installed package name")
				}
				result = append(result, name)
			}
		}
	}
	return result, nil
}
func (a App) installedPackages(ctx context.Context, tool string, managed bool) ([]string, error) {
	run := func(args ...string) ([]byte, error) {
		if managed {
			return a.runPackageCommand(ctx, tool, 2<<20, args...)
		}
		return commandOutput(ctx, tool, nil, 2<<20, args...)
	}
	read := func(args ...string) (string, error) {
		data, e := run(args...)
		return strings.TrimSpace(string(data)), e
	}
	var raw []byte
	var e error
	switch tool {
	case "cargo":
		raw, e = run("install", "--list")
	case "uv":
		raw, e = run("tool", "list")
	case "go":
		bin, e := read("env", "GOBIN")
		if e != nil {
			return nil, e
		}
		if bin == "" {
			path, e := read("env", "GOPATH")
			if e != nil {
				return nil, e
			}
			first, _, _ := strings.Cut(path, string(os.PathListSeparator))
			if first == "" {
				return nil, errors.New("Go binary directory unavailable")
			}
			bin = filepath.Join(first, "bin")
		}
		if _, e := os.Stat(bin); errors.Is(e, fs.ErrNotExist) {
			return nil, nil
		}
		return goPackages(ctx, bin, run)
	case "npm", "pnpm":
		root, e := read("root", "--global")
		if e != nil || !filepath.IsAbs(root) {
			return nil, errors.New("global package root unavailable")
		}
		if _, e := os.Stat(root); errors.Is(e, fs.ErrNotExist) {
			return nil, nil
		}
		data, e := run("list", "--global", "--depth=0", "--json")
		if e != nil {
			return nil, e
		}
		return nodeDependencies(data)
	case "yarn":
		v, e := read("--version")
		if e != nil || !strings.HasPrefix(v, "1.") {
			return nil, errors.New("global inventory requires Yarn Classic")
		}
		raw, e := run("global", "list", "--depth=0", "--json")
		if e != nil {
			return nil, e
		}
		var out []string
		for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
			var msg struct {
				Data struct{ Trees []struct{ Name string } }
			}
			if line == "" {
				continue
			}
			if json.Unmarshal([]byte(line), &msg) != nil {
				return nil, errors.New("invalid Yarn inventory")
			}
			for _, n := range msg.Data.Trees {
				sep := strings.LastIndex(n.Name, "@")
				if sep < 1 || !validPackage(n.Name[:sep]) {
					return nil, errors.New("invalid Yarn package name")
				}
				out = append(out, n.Name[:sep])
			}
		}
		return out, nil
	case "bun":
		base := os.Getenv("BUN_INSTALL")
		if base == "" {
			base = filepath.Join(a.Home, ".bun")
		}
		raw, e := safefile.ReadBounded(filepath.Join(base, "install/global/package.json"), 2<<20)
		if errors.Is(e, fs.ErrNotExist) {
			return nil, nil
		}
		if e != nil {
			return nil, e
		}
		return nodeDependencies(raw)
	default:
		return nil, errors.New("unsupported package inventory")
	}
	if e != nil {
		return nil, e
	}
	var result []string
	for _, line := range strings.Split(string(raw), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 || line[0] == ' ' || line[0] == '\t' || !strings.HasPrefix(fields[1], "v") {
			continue
		}
		if !validPackage(fields[0]) {
			return nil, errors.New("invalid installed package name")
		}
		result = append(result, fields[0])
	}
	return result, nil
}
func goPackages(ctx context.Context, bin string, run func(...string) ([]byte, error)) ([]string, error) {
	raw, e := run("version", "-m", bin)
	if e != nil {
		return nil, e
	}
	var result []string
	for _, line := range strings.Split(string(raw), "\n") {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		f := strings.Fields(line)
		if len(f) >= 2 && f[0] == "path" {
			if !validPackage(f[1]) {
				return nil, errors.New("invalid Go command import path")
			}
			result = append(result, f[1])
		}
	}
	return result, nil
}
func argsInstall(tool, p string) []string {
	switch tool {
	case "cargo":
		return []string{"install", p}
	case "go":
		return []string{"install", p + "@latest"}
	case "uv":
		return []string{"tool", "install", p}
	case "npm":
		return []string{"install", "--global", p}
	case "pnpm", "bun":
		return []string{"add", "--global", p}
	case "yarn":
		return []string{"global", "add", p}
	}
	return nil
}

func (a App) packages(ctx context.Context, op string, t registry.Target, o Options, r *report) error {
	dir, e := repoDataDir(a.Repo, t.Source)
	if e != nil {
		return e
	}
	type planned struct {
		registry.Group
		path             string
		saved, installed []string
	}
	var plan []planned
	var brewfile []byte
	var builds localBuilds
	var buildManifest string
	// Validate every selected input before any package install or snapshot write.
	for _, g := range t.Groups {
		if o.Group != "" && o.Group != g.ID {
			continue
		}
		if g.ID == "thirdparty" {
			buildManifest = filepath.Join(dir, g.Inventory)
			builds, e = loadLocalBuilds(buildManifest)
			if e != nil {
				return fmt.Errorf("ThirdParty build manifest: %w", e)
			}
			continue
		}
		if g.Inventory == "" {
			continue
		}
		path := filepath.Join(dir, g.Inventory)
		p := planned{Group: g, path: path}
		if op == "restore" {
			data, e := safefile.ReadBounded(path, 2<<20)
			if e != nil {
				return fmt.Errorf("cannot read %s", g.Inventory)
			}
			if g.Tool == "brew" {
				brewfile = data
				for _, line := range strings.Split(string(data), "\n") {
					line = strings.TrimSpace(line)
					if line != "" && !strings.HasPrefix(line, "#") {
						p.saved = []string{"Brewfile"}
						break
					}
				}
			} else {
				p.saved, e = manifestPackages(data)
				if e != nil {
					return fmt.Errorf("%s: %w", g.Inventory, e)
				}
			}
		}
		plan = append(plan, p)
	}
	if op == "restore" {
		// Bootstrap dependencies only via the explicitly selected Homebrew group.
		for _, p := range plan {
			if p.Tool != "brew" || len(p.saved) == 0 {
				continue
			}
			if _, e := exec.LookPath("brew"); e != nil {
				return errors.New("Homebrew is required for Brewfile")
			}
			work, e := os.MkdirTemp("", "dotbackup-brew-")
			if e != nil {
				return e
			}
			defer os.RemoveAll(work)
			path := filepath.Join(work, "Brewfile")
			if e := os.WriteFile(path, brewfile, 0600); e != nil {
				return e
			}
			if e := a.progress(ctx, "Installing Homebrew bundle without upgrades", func() error {
				_, e := commandOutput(ctx, "brew", nil, 8<<20, "bundle", "install", "--no-upgrade", "--file="+path)
				return e
			}); e != nil {
				return fmt.Errorf("Homebrew bundle failed; language package installs did not start: %s", a.localCause(e))
			}
			a.record(r, p.ID, "complete", "No upgrades requested", p.path)
		}
	}
	failed := 0
	if op == "restore" {
		if o.Group == "" || o.Group == "hooks" {
			if err := a.packageHooks(ctx, dir, brewfile, r); err != nil {
				failed++
				a.record(r, "hooks", "failed", a.localCause(err), "")
			}
		}
		if o.Group == "" || o.Group == "app_settings" {
			if err := a.appSettings(ctx, op, dir, r); err != nil {
				failed++
				a.record(r, "app settings", "failed", a.localCause(err), "")
			}
		}
	}
	preflightFailed := false
	if len(plan) > 0 {
		a.section("Package inventories")
	}
	for i := range plan {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		p := &plan[i]
		if op == "restore" && (len(p.saved) == 0 || p.Tool == "brew") {
			continue
		}
		if op == "restore" && scopedToolchain(p.Tool) {
			if err := a.progress(ctx, "Checking "+p.Tool+" toolchain", func() error { return a.prepareToolchain(ctx, p.Tool, false) }); err != nil {
				failed++
				preflightFailed = true
				a.record(r, p.ID, "failed", "Toolchain not ready: "+a.localCause(err), p.path)
				continue
			}
		} else if _, e := exec.LookPath(p.Tool); e != nil {
			if op == "restore" {
				failed++
				preflightFailed = true
				a.record(r, p.ID, "failed", "Required installer is unavailable; no language installs started", p.path)
			} else {
				a.record(r, p.ID, "skipped", "Installer unavailable; previous inventory retained", p.path)
			}
			continue
		}
		if op == "backup" && p.Tool == "brew" {
			e := a.progress(ctx, "Capturing Homebrew inventory", func() error { return a.captureBrewfile(ctx, p.path) })
			if e != nil {
				failed++
				a.record(r, p.ID, "failed", a.localCause(e)+"; previous inventory retained", p.path)
			} else {
				a.record(r, p.ID, "saved", "", p.path)
			}
			continue
		}
		label := "Reading " + p.Tool + " inventory"
		if op == "backup" {
			label = "Capturing " + p.Tool + " inventory"
		}
		e = a.progress(ctx, label, func() error {
			var err error
			p.installed, err = a.installedPackages(ctx, p.Tool, op == "restore")
			return err
		})
		if e == nil && op == "backup" {
			slices.Sort(p.installed)
			data := "# Installed packages (one per line)\n"
			for _, pkg := range slices.Compact(p.installed) {
				if p.Tool == "npm" && (pkg == "pnpm" || pkg == "yarn") {
					continue
				}
				data += pkg + "\n"
			}
			e = safefile.ReplaceRegular(p.path, []byte(data))
		}
		if e != nil {
			failed++
			preflightFailed = true
			a.record(r, p.ID, "failed", a.localCause(e), p.path)
		} else if op == "backup" {
			a.record(r, p.ID, "saved", "Installed package names only", p.path)
		}
	}
	if preflightFailed && op == "restore" {
		return errors.New("language package preflight failed; no language installs started")
	}
	if op == "backup" && (o.Group == "" || o.Group == "hooks") {
		a.section("Gatekeeper audit")
		if err := a.captureQuarantine(ctx, dir, r); err != nil {
			failed++
			a.record(r, "Gatekeeper audit", "failed", err.Error(), "")
		}
	}
	if op == "backup" && (o.Group == "" || o.Group == "app_settings") {
		a.section("Portable app settings")
		if err := a.bufferedProgress(r, func(quiet App) error {
			return a.progress(ctx, "Capturing portable app settings", func() error { return quiet.appSettings(ctx, op, dir, r) })
		}); err != nil {
			failed++
			a.record(r, "app settings", "failed", a.localCause(err), "")
		}
	}
	if op == "restore" {
		for _, p := range plan {
			if p.Tool == "brew" {
				continue
			}
			for _, pkg := range p.saved {
				// Older snapshots listed manager bootstraps among regular npm tools.
				if p.Tool == "npm" && (pkg == "pnpm" || pkg == "yarn") {
					continue
				}
				if ctx.Err() != nil {
					return ctx.Err()
				}
				step := p.Tool + " " + pkg
				if slices.Contains(p.installed, pkg) {
					a.record(r, step, "skipped", "Already installed", "")
					continue
				}
				if p.Tool == "npm" && pkg == "obsidian-knowledge-cli" {
					a.record(r, step, "manual", "Local package: run sh scripts/integrations/obsidian-knowledge-cli/install.sh from the repo root", "")
					continue
				}
				if e := a.progress(ctx, "Installing "+step, func() error { _, e := a.runPackageCommand(ctx, p.Tool, 8<<20, argsInstall(p.Tool, pkg)...); return e }); e != nil {
					failed++
					a.record(r, step, "failed", a.localCause(e), "")
				} else {
					a.record(r, step, "installed", "", "")
				}
			}
		}
	}
	if buildManifest != "" {
		if err := a.thirdParty(ctx, op, builds, buildManifest, o.Debug, r); err != nil {
			failed++
			a.record(r, "ThirdParty builds", "failed", a.localCause(err), buildManifest)
		}
	}
	if o.Group == "" {
		a.record(r, "Miscfile", "manual", "Review applications that require manual installation", filepath.Join(dir, "Miscfile"))
	}
	if failed > 0 {
		return errors.New("one or more package operations failed")
	}
	return nil
}

const keepCask = "# dotbackup: keep"

var keepCaskLine = regexp.MustCompile(`^cask "([a-zA-Z0-9@+./_-]+)"$`)

// Homebrew only dumps currently managed packages. Preserve explicit, reviewed
// cask intent for apps that were installed independently on the source machine.
func preserveExplicitCasks(capture, prior []byte) ([]byte, error) {
	var marked []string
	old := strings.Split(string(prior), "\n")
	for i, line := range old {
		if strings.TrimSpace(line) != keepCask {
			continue
		}
		if i+1 == len(old) || !keepCaskLine.MatchString(strings.TrimSpace(old[i+1])) {
			return nil, errors.New("dotbackup: keep must precede a plain cask declaration")
		}
		line := strings.TrimSpace(old[i+1])
		if !slices.Contains(marked, line) {
			marked = append(marked, line)
		}
	}
	if len(marked) == 0 {
		return capture, nil
	}
	lines := strings.Split(strings.TrimRight(string(capture), "\n"), "\n")
	for _, intent := range marked {
		found := false
		for i, line := range lines {
			if line == intent || strings.HasPrefix(line, intent+",") {
				// Use the reviewed declaration rather than live install flags.
				lines = slices.Insert(lines, i, keepCask)
				lines[i+1] = intent
				found = true
				break
			}
		}
		if !found {
			lines = append(lines, keepCask, intent)
		}
	}
	return []byte(strings.Join(lines, "\n") + "\n"), nil
}

func (a App) captureBrewfile(ctx context.Context, destination string) error {
	tmp, err := os.MkdirTemp("", "dotbackup-bundle-")
	if err != nil {
		return fmt.Errorf("create private Brewfile staging area: %w", err)
	}
	defer os.RemoveAll(tmp)
	path := filepath.Join(tmp, "Brewfile")
	_, err = commandOutput(ctx, "brew", nil, 8<<20, "bundle", "dump", "--mas", "--tap", "--cask", "--formula", "--no-vscode", "--file="+path)
	if err != nil {
		return fmt.Errorf("brew bundle dump: %w (rerun brew bundle dump --file=- to inspect Homebrew output)", err)
	}
	data, err := safefile.ReadBounded(path, 2<<20)
	if err != nil {
		return fmt.Errorf("read staged Brewfile: %w", err)
	}
	pins, err := safefile.ReadBounded(filepath.Join(a.Repo, ".config/zsh/plugins.tsv"), 1<<20)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("read Zsh plugin pins: %w", err)
	}
	pinned := map[string]bool{}
	for _, line := range strings.Split(string(pins), "\n") {
		name, _, ok := strings.Cut(line, "\t")
		if ok && !strings.HasPrefix(name, "#") {
			pinned[name] = true
		}
	}
	var kept []string
	for _, line := range strings.Split(string(data), "\n") {
		if formula, ok := strings.CutPrefix(line, `brew "`); ok {
			name, _, _ := strings.Cut(formula, `"`)
			if pinned[name] {
				continue
			}
		}
		kept = append(kept, line)
	}
	data = []byte(strings.Join(kept, "\n"))
	if len(strings.TrimSpace(string(data))) == 0 {
		return errors.New("Homebrew produced an empty Brewfile")
	}
	prior, err := safefile.ReadBounded(destination, 2<<20)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("read existing package intent: %w", err)
	}
	data, err = preserveExplicitCasks(data, prior)
	if err != nil {
		return err
	}
	if err := safefile.ReplaceRegular(destination, data); err != nil {
		return fmt.Errorf("save Brewfile: %w", err)
	}
	return nil
}
