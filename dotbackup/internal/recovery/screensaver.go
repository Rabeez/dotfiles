package recovery

import (
	"context"
	"errors"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"

	"dotbackup/internal/safefile"
)

func (a App) screensaver(ctx context.Context, op, dir string, r *report) error {
	const domain = "com.apple.screensaver"
	path := filepath.Join(dir, "screensaver-idle.txt")
	parse := func(raw []byte) (int, error) {
		n, err := strconv.Atoi(strings.TrimSpace(string(raw)))
		if err != nil || n < 0 || n > 86400 {
			return 0, errors.New("invalid screen-saver idle time")
		}
		return n, nil
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking screen-saver idle time", func() error {
			read := func() (int, error) {
				raw, err := commandOutput(ctx, "/usr/bin/defaults", nil, 4096, "-currentHost", "read", domain, "idleTime")
				if err != nil {
					return 0, err
				}
				return parse(raw)
			}
			if op == "backup" {
				n, err := read()
				if err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(path, []byte(strconv.Itoa(n)+"\n")); err != nil {
					return err
				}
				quiet.record(r, "Screen saver", "saved", "Host-neutral idle time; module and wallpaper unchanged", path)
				return nil
			}
			saved, err := safefile.ReadBounded(path, 128)
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			wanted, err := parse(saved)
			if err != nil {
				return err
			}
			if current, err := read(); err != nil || current != wanted {
				if _, err := commandOutput(ctx, "/usr/bin/defaults", nil, 4096, "-currentHost", "write", domain, "idleTime", "-int", strconv.Itoa(wanted)); err != nil {
					return err
				}
			}
			got, err := read()
			if err != nil || got != wanted {
				return errors.New("screen-saver idle time did not read back; retry mac_system")
			}
			quiet.record(r, "Screen saver", "verified", "Read back restored idle time", path)
			return nil
		})
	})
}
