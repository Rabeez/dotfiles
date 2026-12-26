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
	"strings"

	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

type setupTask struct {
	id, label string
	phase     int
	needs     []string
	run       func(context.Context, *report) error
}
type checkpoint struct {
	Status string  `json:"status"`
	Events []event `json:"events"`
}

func (a App) setupTasks(m registry.Manifest) []setupTask {
	packages, _ := m.Lookup("external_tools")
	mac, _ := m.Lookup("mac_system")
	programming, _ := m.Lookup("programming_data")
	script := func(name string, args ...string) func(context.Context, *report) error {
		return func(ctx context.Context, r *report) error {
			// These are setup helpers, not backup/restore adapters. Preserve their own
			// prompts when running interactively, but do not mix output into JSON.
			path := filepath.Join(a.Repo, "scripts/system_setup", name)
			var cmd *exec.Cmd
			if name == "setup_pi.sh" {
				var err error
				cmd, err = resolvedNodeScript(ctx, path, args...)
				if err != nil {
					return err
				}
			} else {
				cmd = exec.CommandContext(ctx, path, args...)
			}
			cmd.Dir = a.Repo
			cmd.Stdin = a.In
			cmd.Stdout = a.ErrOut
			cmd.Stderr = a.ErrOut
			return cmd.Run()
		}
	}
	required := func(tools ...string) func(context.Context, *report) error {
		return func(_ context.Context, _ *report) error {
			for _, tool := range tools {
				if _, e := exec.LookPath(tool); e != nil {
					return fmt.Errorf("%s is unavailable", tool)
				}
			}
			return nil
		}
	}
	var ts []setupTask
	ts = append(ts, setupTask{"homebrew", "Homebrew bundle", 1, nil, func(ctx context.Context, r *report) error {
		return a.packages(ctx, "restore", packages, Options{Apply: true, Group: "homebrew"}, r)
	}})
	ts = append(ts, setupTask{"toolchains", "Prepare stable programming toolchains", 1, []string{"homebrew"}, a.freshToolchains})
	for _, g := range packages.Groups {
		if g.ID == "homebrew" || g.ID == "app_settings" || g.ID == "thirdparty" {
			continue
		}
		name := g.ID
		needs := []string{"toolchains"}
		if name == "hooks" {
			needs = []string{"homebrew"}
		}
		ts = append(ts, setupTask{"packages_" + name, "Package group " + name, 1, needs, func(ctx context.Context, r *report) error {
			return a.packages(ctx, "restore", packages, Options{Apply: true, Group: name}, r)
		}})
	}
	ts = append(ts,
		setupTask{"stow_tools", "Stow and GNU utilities", 1, nil, required("stow", "gstat", "ggrep")},
		setupTask{"deploy", "Stow dry-run and deploy dotfiles", 1, []string{"stow_tools"}, script("deploy_dotfiles.sh")},
		setupTask{"packages_app_settings", "Restore and verify app preferences and associations", 1, []string{"homebrew", "toolchains", "deploy"}, func(ctx context.Context, r *report) error {
			return a.packages(ctx, "restore", packages, Options{Apply: true, Group: "app_settings"}, r)
		}},
		setupTask{"obsidian_knowledge_cli", "Install the pinned Obsidian retrieval CLI", 1, []string{"homebrew", "packages_npm"}, func(ctx context.Context, r *report) error {
			return a.progress(ctx, "Installing and verifying the Obsidian retrieval CLI", func() error {
				bin, args := nodeCommand(filepath.Join(a.Repo, "scripts/integrations/obsidian-knowledge-cli/install.sh"))
				_, err := commandOutput(ctx, bin, append(os.Environ(), "DOTBACKUP_MANAGED_NODE=1"), 1<<20, args...)
				return err
			})
		}},
		setupTask{"plugins", "Configure shell and terminal plugins", 1, []string{"deploy"}, script("install_plugins.sh")},
		setupTask{"patched_apps", "Build and install the pinned Pane and Vicinae patches", 1, []string{"homebrew"}, script("install_patched_apps.sh", "--apply")},
		setupTask{"neovim", "Restore ThirdParty local builds", 1, []string{"homebrew", "toolchains", "deploy"}, func(ctx context.Context, r *report) error {
			return a.packages(ctx, "restore", packages, Options{Apply: true, Group: "thirdparty"}, r)
		}},
		setupTask{"neovim_plugins", "Configure Neovim plugins", 1, []string{"deploy", "neovim"}, script("setup_nvim_plugins.sh")},
		setupTask{"pi_check", "Check Pi runtime compatibility", 1, []string{"toolchains"}, script("setup_pi.sh", "--check")},
		setupTask{"pi", "Configure Pi", 1, []string{"deploy", "pi_check"}, script("setup_pi.sh")},
		setupTask{"mac_system", "Restore macOS preferences with rollback", 2, nil, func(ctx context.Context, r *report) error { return a.preferences(ctx, "restore", mac, r) }},
		setupTask{"programming_data", "Offer isolated Programming recovery", 2, nil, func(ctx context.Context, r *report) error {
			if !a.interactive() {
				return errors.New("requires a TTY; rerun in Terminal")
			}
			return a.programming(ctx, "restore", programming, true, r)
		}},
		setupTask{"browser_settings", "Restore portable settings to an existing Helium Default profile", 2, nil, func(ctx context.Context, r *report) error {
			browser, _ := m.Lookup("browser")
			return a.browser(ctx, "restore", browser, Options{Apply: true, Only: []string{"settings"}}, r)
		}},
		setupTask{"browser_extensions", "Check Helium extensions and report remaining install/import steps", 2, nil, func(ctx context.Context, r *report) error {
			browser, _ := m.Lookup("browser")
			return a.browser(ctx, "restore", browser, Options{Apply: true, Only: []string{"extensions"}}, r)
		}},
		setupTask{"bookmarks", "Offer isolated browser bookmark recovery (no profile replacement)", 2, nil, func(ctx context.Context, r *report) error {
			browser, _ := m.Lookup("browser")
			return a.browser(ctx, "restore", browser, Options{Apply: true, Only: []string{"bookmarks"}, StageBookmarks: true}, r)
		}},
	)
	return ts
}
func (a App) setup(ctx context.Context, phase int, apply bool, retry string, r *report) error {
	m, e := registry.Load(a.Repo)
	if e != nil {
		return e
	}
	tasks := a.setupTasks(m)
	known := retry == ""
	for _, t := range tasks {
		if t.id == retry && t.phase == phase {
			known = true
		}
	}
	if !known {
		return errors.New("unknown --retry step for this phase")
	}
	if !apply {
		r.Status = "planned"
		for _, t := range tasks {
			if (phase == 0 || phase == t.phase) && (retry == "" || retry == t.id) {
				a.record(r, t.id, "proposed", t.label, "")
			}
		}
		return nil
	}
	if os.Getuid() == 0 {
		return errors.New("setup must run as the macOS login user, not root")
	}
	abs, e := filepath.Abs(a.Repo)
	if e != nil {
		return e
	}
	homeRepo := filepath.Join(a.Home, "dotfiles")
	if abs != homeRepo {
		return errors.New("setup apply requires a checkout at ~/dotfiles")
	}
	dir := filepath.Join(a.Home, ".local/state/dotbackup/setup")
	if e := os.MkdirAll(dir, 0700); e != nil {
		return e
	}
	lock := filepath.Join(dir, "setup.lock")
	if e := os.Mkdir(lock, 0700); e != nil {
		return errors.New("another setup is active or left setup.lock; inspect before removing it")
	}
	defer os.Remove(lock)
	path := filepath.Join(dir, "outcomes.json")
	state := map[string]checkpoint{}
	raw, e := safefile.ReadPrivate(path, 8<<20)
	if e == nil {
		if json.Unmarshal(raw, &state) != nil || state == nil {
			return errors.New("invalid setup checkpoint")
		}
	} else if !errors.Is(e, fs.ErrNotExist) {
		return errors.New("unreadable private setup checkpoint")
	}
	save := func() error {
		raw, e := json.Marshal(state)
		if e != nil {
			return e
		}
		return safefile.WriteAtomic(path, raw)
	}
	if e := a.runSetupTasks(ctx, tasks, phase, retry, state, save, r); e != nil {
		return e
	}

	incomplete := false
	if phase != 1 {
		// The shell bootstrap records its result separately so it can work before Go.
		raw, e := safefile.ReadPrivate(filepath.Join(dir, "globals.status"), 1024)
		if e != nil || string(raw) != "complete\n" {
			detail := "Rerun scripts/system_setup/step0-globals.sh --apply"
			if e == nil && len(raw) > 0 {
				detail = strings.TrimSpace(string(raw)) + "; " + detail
			}
			a.record(r, "globals", "incomplete", detail, "")
			incomplete = true
		} else {
			a.record(r, "globals", "complete", "Step 0 checkpoint", "")
		}
	}
	for _, t := range tasks {
		if phase == 1 && t.phase != 1 {
			continue
		}
		status := state[t.id].Status
		if status == "complete" {
			if t.phase != phase || retry != "" {
				for _, old := range state[t.id].Events {
					if old.Path != "" && (old.Status == "verified" || old.Status == "saved") {
						a.record(r, old.Step, old.Status, old.Detail, old.Path)
					}
				}
			}
			continue
		}
		if status == "" {
			status = "not run"
		}
		incomplete = true
		a.record(r, t.id, status, fmt.Sprintf("Retry: dotbackup setup %d --apply --retry %s", t.phase, t.id), "")
	}
	if incomplete {
		return errors.New("setup incomplete; retry failed or blocked steps after addressing their prerequisites")
	}
	return nil
}

func (a App) Setup(ctx context.Context, label string, phase int, apply bool, retry string) error {
	return a.runReport("setup", label, func(r *report) error {
		if !apply {
			args := "setup " + label
			if retry != "" {
				args += " --retry " + shellQuote(retry)
			}
			r.applyCommand = a.previewCommand(args)
		}
		return a.setup(ctx, phase, apply, retry, r)
	})
}

func (a App) runSetupTasks(ctx context.Context, tasks []setupTask, phase int, retry string, state map[string]checkpoint, save func() error, r *report) error {
	for _, t := range tasks {
		if (phase != 0 && phase != t.phase) || (retry != "" && retry != t.id) {
			continue
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		start := len(r.Events)
		status := "complete"
		detail := t.label
		blocked := []string{}
		for _, need := range t.needs {
			if state[need].Status != "complete" {
				blocked = append(blocked, need)
			}
		}
		if len(blocked) > 0 {
			status = "blocked"
			detail = "Requires: " + strings.Join(blocked, ", ")
		} else {
			// Invalidate the previous outcome before a potentially mutating operation.
			state[t.id] = checkpoint{Status: "interrupted"}
			if e := save(); e != nil {
				return e
			}
			if e := t.run(ctx, r); e != nil {
				status = "failed"
				if errors.Is(e, errDeclined) {
					status = "declined"
				}
				detail = e.Error()
			}
		}
		a.record(r, t.id, status, detail, "")
		state[t.id] = checkpoint{Status: status, Events: r.Events[start:]}
		if e := save(); e != nil {
			return e
		}
	}
	return nil
}
