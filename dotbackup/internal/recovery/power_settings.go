package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"dotbackup/internal/safefile"
)

var powerKeys = []string{"displaysleep"}
var powerSources = []string{"AC Power", "Battery Power"}

type powerPolicy map[string]map[string]int

func validPowerValue(key string, value int) bool {
	return key == "displaysleep" && value >= 0 && value <= 1440
}

func parsePowerSettings(raw string) powerPolicy {
	out := powerPolicy{}
	source := ""
	for _, line := range strings.Split(raw, "\n") {
		if strings.HasSuffix(strings.TrimSpace(line), ":") {
			source = strings.TrimSuffix(strings.TrimSpace(line), ":")
			continue
		}
		if source != "AC Power" && source != "Battery Power" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) != 2 {
			continue
		}
		n, err := strconv.Atoi(fields[1])
		if err != nil || !validPowerValue(fields[0], n) {
			continue
		}
		if out[source] == nil {
			out[source] = map[string]int{}
		}
		out[source][fields[0]] = n
	}
	return out
}

func decodePowerSnapshot(raw []byte) (powerPolicy, error) {
	var out powerPolicy
	if err := json.Unmarshal(raw, &out); err != nil || len(out) == 0 || len(out) > 2 {
		return nil, errors.New("invalid power policy snapshot")
	}
	for source, values := range out {
		if (source != "AC Power" && source != "Battery Power") || len(values) == 0 {
			return nil, errors.New("unknown saved power source")
		}
		for key, value := range values {
			if !validPowerValue(key, value) {
				return nil, fmt.Errorf("invalid saved power setting %s", key)
			}
		}
	}
	return out, nil
}

func (a App) powerSettings(ctx context.Context, op, dir string, r *report) error {
	path := filepath.Join(dir, "display-timeout.json")
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking macOS display timeout", func() error {
			read := func() (powerPolicy, error) {
				raw, err := commandOutput(ctx, "/usr/bin/pmset", nil, 32<<10, "-g", "custom")
				if err != nil {
					return nil, err
				}
				policy := parsePowerSettings(string(raw))
				if len(policy) == 0 {
					return nil, errors.New("no supported power settings reported")
				}
				return policy, nil
			}
			if op == "backup" {
				current, err := read()
				if err != nil {
					return err
				}
				if previous, err := safefile.ReadBounded(path, 8192); err == nil {
					saved, err := decodePowerSnapshot(previous)
					if err != nil {
						return err
					}
					for source, values := range saved {
						for key := range values {
							if _, ok := current[source][key]; !ok {
								return errors.New("source no longer reports a saved power setting; previous snapshot retained")
							}
						}
					}
				} else if !errors.Is(err, fs.ErrNotExist) {
					return err
				}
				raw, err := json.MarshalIndent(current, "", "  ")
				if err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(path, append(raw, '\n')); err != nil {
					return err
				}
				quiet.record(r, "Display timeout", "saved", "Portable display timeouts", path)
				return nil
			}
			raw, err := safefile.ReadBounded(path, 8192)
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			saved, err := decodePowerSnapshot(raw)
			if err != nil {
				return err
			}
			current, err := read()
			if err != nil {
				return err
			}
			changes := map[string][]string{}
			for _, source := range powerSources {
				for _, key := range powerKeys {
					wanted, ok := saved[source][key]
					if !ok {
						continue
					}
					old, ok := current[source][key]
					if !ok {
						return fmt.Errorf("target does not support %s on %s; display timeout not changed", key, source)
					}
					if wanted != old {
						changes[source] = append(changes[source], key, strconv.Itoa(wanted))
					}
				}
			}
			if len(changes) == 0 {
				quiet.record(r, "Display timeout", "unchanged", "Effective display timeouts already match", path)
				return nil
			}
			rollbackRoot, err := plainSettingsPath(a.Home, ".local/state/dotfiles/mac-restore")
			if err != nil {
				return err
			}
			if err := os.MkdirAll(rollbackRoot, 0700); err != nil {
				return err
			}
			rollback, err := os.MkdirTemp(rollbackRoot, "power-before.")
			if err != nil {
				return err
			}
			prior, err := json.MarshalIndent(current, "", "  ")
			if err != nil {
				os.RemoveAll(rollback)
				return err
			}
			if err := os.WriteFile(filepath.Join(rollback, "before.json"), prior, 0600); err != nil {
				os.RemoveAll(rollback)
				return err
			}
			quiet.record(r, "Display timeout rollback", "saved", "Prior source settings for partial failure", rollback)
			for i, source := range powerSources {
				if len(changes[source]) == 0 {
					continue
				}
				flag := []string{"-c", "-b"}[i]
				_, err := commandOutput(ctx, "/usr/bin/sudo", nil, 4096, append([]string{"-n", "/usr/bin/pmset", flag}, changes[source]...)...)
				if err != nil {
					return errors.New("pmset could not apply saved display timeout; authorize sudo with sudo -v in the desktop user terminal and retry mac_system; an earlier timeout may have applied")
				}
			}
			verified, err := read()
			if err != nil {
				return err
			}
			for source, values := range saved {
				for key, expected := range values {
					if got, ok := verified[source][key]; !ok || got != expected {
						return fmt.Errorf("power setting %s on %s did not match; retry mac_system", key, source)
					}
				}
			}
			quiet.record(r, "Display timeout", "verified", "Read back saved display timeouts", path)
			return nil
		})
	})
}
