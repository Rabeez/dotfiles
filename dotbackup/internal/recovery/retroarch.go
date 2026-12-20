package recovery

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"dotbackup/internal/safefile"
)

var retroarchLine = regexp.MustCompile(`^([A-Za-z0-9_.-]+)\s*=\s*"([^"\x00\r\n]*)"$`)
var retroarchFiles = []string{"retroarch.cfg", "FCEUmm/FCEUmm.opt", "Genesis Plus GX/Genesis Plus GX.opt", "NeoCD/NeoCD.opt", "gpSP/gpSP.opt"}

func retroarchMerge(current, tracked []byte) ([]byte, error) {
	lines := strings.Split(string(current), "\n")
	for _, line := range strings.Split(strings.TrimSpace(string(tracked)), "\n") {
		wanted := retroarchLine.FindStringSubmatch(line)
		if wanted == nil || strings.ContainsAny(wanted[2], "/\\") {
			return nil, errors.New("non-portable RetroArch option")
		}
		found := -1
		for i, old := range lines {
			if v := retroarchLine.FindStringSubmatch(strings.TrimSpace(old)); v != nil && v[1] == wanted[1] {
				if found != -1 {
					return nil, errors.New("duplicate RetroArch option; destination unchanged")
				}
				found = i
			}
		}
		if found != -1 {
			if strings.TrimSpace(lines[found]) != line {
				lines[found] = line
			}
			continue
		}
		if len(lines) > 0 && lines[len(lines)-1] == "" {
			lines[len(lines)-1] = line
			lines = append(lines, "")
		} else {
			lines = append(lines, line, "")
		}
	}
	return []byte(strings.Join(lines, "\n")), nil
}

func (a App) retroarchSettings(ctx context.Context, op string, r *report) error {
	repo, err := filepath.EvalSymlinks(a.Repo)
	if err != nil {
		return err
	}
	const source = ".config/retroarch-recovery"
	const dest = "Library/Application Support/RetroArch/config"
	root, err := plainSettingsPath(repo, source)
	if err != nil {
		return err
	}
	if _, err := os.Stat(root); errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	if op == "restore" && !a.desktopInstalled("RetroArch") {
		return errors.New("tracked settings require a compatible RetroArch installation")
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking native RetroArch options", func() error {
			type update struct {
				path string
				raw  []byte
			}
			var changes []update
			for _, rel := range retroarchFiles {
				src, err := plainSettingsPath(repo, filepath.Join(source, rel))
				if err != nil {
					return err
				}
				path, err := plainSettingsPath(a.Home, filepath.Join(dest, rel))
				if err != nil {
					return err
				}
				tracked, err := safefile.ReadBounded(src, 32<<10)
				if err != nil {
					return err
				}
				current, err := safefile.ReadBounded(path, 512<<10)
				if err != nil && !errors.Is(err, fs.ErrNotExist) {
					return err
				}
				merged, err := retroarchMerge(current, tracked)
				if err != nil {
					return err
				}
				if !bytes.Equal(current, merged) {
					changes = append(changes, update{path, merged})
				}
			}
			if op == "backup" {
				if len(changes) > 0 {
					return errors.New("RetroArch options differ from .config/retroarch-recovery; review the portable options in dotfiles")
				}
				quiet.record(r, "RetroArch", "unchanged", "Tracked UI and core options match the native config", root)
				return nil
			}
			if err := closed(ctx, "RetroArch"); err != nil {
				return err
			}
			for _, c := range changes {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := os.MkdirAll(filepath.Dir(c.path), 0700); err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(c.path, c.raw); err != nil {
					return err
				}
				actual, err := safefile.ReadBounded(c.path, 512<<10)
				if err != nil || !bytes.Equal(actual, c.raw) {
					return errors.New("could not verify RetroArch options")
				}
			}
			quiet.record(r, "RetroArch", "verified", "Merged tracked UI and core options; game and device paths retained", root)
			return nil
		})
	})
}
