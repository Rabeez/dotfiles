package recovery

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"

	"dotbackup/internal/registry"
)

func (a *App) Doctor(ctx context.Context, online bool) error {
	return a.runReport("doctor", "", func(r *report) error {
		m, err := registry.Load(a.Repo)
		if err != nil {
			return err
		}
		a.record(r, "manifest", "valid", "Version 1; personal profile", "")
		if _, set := os.LookupEnv("DOTFILES_B2_DEST"); set {
			if _, err := registry.ProgrammingDestination(a.Repo); err != nil {
				return err
			}
		}
		for _, t := range m.Targets {
			for _, tool := range t.Requires {
				if _, err := exec.LookPath(tool); err != nil {
					a.record(r, t.ID, "unavailable", tool, "")
				}
			}
		}
		browser, _ := m.Lookup("browser")
		browserDir, err := plainSettingsPath(a.Repo, browser.Source)
		if err != nil {
			return err
		}
		if err := a.progress(ctx, "Validating portable browser backup inputs", func() error {
			if _, e := readHeliumSnapshot(filepath.Join(browserDir, heliumDomain+".plist")); e != nil {
				return e
			}
			_, e := readHeliumExtensions(ctx, browserDir)
			return e
		}); err != nil {
			return errors.New("browser settings or extension backup validation failed: " + err.Error())
		}
		a.record(r, "browser inputs", "valid", "Helium preferences, extension inventory and linked exports", browserDir)
		if online {
			var failures []error
			for _, test := range []func() error{func() error {
				t, _ := m.Lookup("programming_data")
				return a.programming(ctx, "restore", t, false, r)
			}, func() error { return a.bookmarks(ctx, false, r) }} {
				if err := test(); err != nil {
					a.record(r, "remote check", "failed", err.Error(), "")
					failures = append(failures, err)
				}
			}
			if len(failures) > 0 {
				return errors.New("one or more remote checks failed")
			}
		}
		return nil
	})
}
