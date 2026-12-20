package recovery

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"

	"dotbackup/internal/safefile"
	"howett.net/plist"
)

var subtitleLanguages = regexp.MustCompile(`^[A-Za-z0-9_,; -]{0,240}$`)

func (a App) iinaSubtitleSettings(ctx context.Context, op, dir string, r *report) error {
	snapshot := filepath.Join(dir, "iina-subtitles.plist")
	path, err := plainSettingsPath(a.Home, "Library/Application Support/com.colliderli.iina/plugins/.preferences/io.iina.opensub.plist")
	if err != nil {
		return err
	}
	read := func(path string) (map[string]any, error) {
		raw, err := safefile.ReadBounded(path, 32<<10)
		if errors.Is(err, fs.ErrNotExist) {
			return map[string]any{}, nil
		}
		if err != nil {
			return nil, err
		}
		return decodePlist(raw)
	}
	check := func(v any) (string, error) {
		s, ok := v.(string)
		if !ok || !subtitleLanguages.MatchString(s) {
			return "", errors.New("invalid IINA subtitle language preferences")
		}
		return s, nil
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking IINA subtitle plugin options", func() error {
			put := func(path string, data map[string]any) error {
				raw, err := plist.MarshalIndent(data, plist.XMLFormat, "\t")
				if err != nil {
					return err
				}
				return safefile.ReplaceRegular(path, raw)
			}
			if op == "backup" {
				current, err := read(path)
				if err != nil {
					return err
				}
				if current["languages"] == nil {
					return nil
				}
				lang, err := check(current["languages"])
				if err != nil {
					return err
				}
				if err := put(snapshot, map[string]any{"languages": lang}); err != nil {
					return err
				}
				quiet.record(r, "IINA subtitle plugin", "saved", "Languages only; account details excluded", snapshot)
				return nil
			}
			saved, err := read(snapshot)
			if err != nil || len(saved) == 0 {
				return err
			}
			if len(saved) != 1 {
				return errors.New("invalid IINA subtitle snapshot")
			}
			lang, err := check(saved["languages"])
			if err != nil {
				return err
			}
			if !a.desktopInstalled("IINA") {
				return errors.New("saved subtitles require IINA")
			}
			if err := closed(ctx, "IINA"); err != nil {
				return err
			}
			current, err := read(path)
			if err != nil {
				return err
			}
			if current["languages"] != lang {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
					return err
				}
				current["languages"] = lang
				if err := put(path, current); err != nil {
					return err
				}
			}
			actual, err := read(path)
			if err != nil || actual["languages"] != lang {
				return errors.New("could not verify IINA subtitle languages")
			}
			quiet.record(r, "IINA subtitle plugin", "verified", "Languages read back", snapshot)
			return nil
		})
	})
}
