package recovery

import (
	"context"
	"errors"
	"os"
	"os/exec"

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
