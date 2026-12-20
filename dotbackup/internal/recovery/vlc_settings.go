package recovery

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"dotbackup/internal/safefile"
)

const vlcStyleKey = "macosx-interfacestyle"

// Edit only the active key in VLC's native macosx section. Preserve all
// unrelated options, including the local audio device, on the target.
func vlcStyle(raw []byte, replacement string) (string, []byte, error) {
	if !bytes.Equal(bytes.ToValidUTF8(raw, nil), raw) || bytes.ContainsRune(raw, 0) {
		return "", nil, errors.New("invalid VLC preferences text")
	}
	eol := "\n"
	if bytes.Contains(raw, []byte("\r\n")) {
		eol = "\r\n"
	}
	lines := strings.Split(string(raw), "\n")
	section, style := "", ""
	insertion, index := -1, -1
	for i, line := range lines {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			name, _, _ := strings.Cut(strings.TrimPrefix(line, "["), "]")
			section = name
			if section == "macosx" && insertion == -1 {
				insertion = i + 1
			}
			continue
		}
		key, value, found := strings.Cut(line, "=")
		if section != "macosx" || !found || strings.TrimSpace(key) != vlcStyleKey {
			continue
		}
		value = strings.TrimSpace(value)
		if index >= 0 || (value != "0" && value != "1") {
			return "", nil, errors.New("ambiguous or invalid VLC interface style")
		}
		style, index = value, i
	}
	if replacement == "" || replacement == style {
		return style, raw, nil
	}
	if replacement != "0" && replacement != "1" {
		return "", nil, errors.New("invalid VLC interface style snapshot")
	}
	line := vlcStyleKey + "=" + replacement
	if index >= 0 {
		if strings.HasSuffix(lines[index], "\r") {
			line += "\r"
		}
		lines[index] = line
	} else if insertion >= 0 {
		// A final header with no line terminator needs a separate append.
		if insertion == len(lines) {
			return style, append(raw, []byte(eol+line+eol)...), nil
		}
		if eol == "\r\n" {
			line += "\r"
		}
		lines = append(lines[:insertion], append([]string{line}, lines[insertion:]...)...)
	} else {
		out := append([]byte(nil), raw...)
		if len(out) > 0 && !bytes.HasSuffix(out, []byte("\n")) {
			out = append(out, eol...)
		}
		return style, append(out, []byte("[macosx]"+eol+line+eol)...), nil
	}
	return style, []byte(strings.Join(lines, "\n")), nil
}

func (a App) vlcSettings(ctx context.Context, op, dir string, r *report) error {
	snapshot := filepath.Join(dir, "vlc-vlcrc")
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking VLC interface preferences", func() error {
			currentIntent, err := safefile.ReadBounded(snapshot, 1024)
			if err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
			if op == "restore" && currentIntent == nil {
				return nil
			}
			path, err := plainSettingsPath(a.Home, "Library/Preferences/org.videolan.vlc/vlcrc")
			if err != nil {
				return err
			}
			if op == "restore" {
				if !a.desktopInstalled("VLC") {
					return errors.New("saved settings require VLC; install it and retry app settings")
				}
				if err := closed(ctx, "VLC"); err != nil {
					return err
				}
			}
			current, err := safefile.ReadBounded(path, 1<<20)
			if err != nil && !errors.Is(err, fs.ErrNotExist) {
				return err
			}
			if op == "backup" {
				style, _, err := vlcStyle(current, "")
				if err != nil {
					return err
				}
				if style == "" {
					quiet.record(r, "VLC interface", "skipped", "No explicit interface style; previous snapshot retained", snapshot)
					return nil
				}
				expected := []byte("[macosx]\n" + vlcStyleKey + "=" + style + "\n")
				if !bytes.Equal(currentIntent, expected) {
					if err := safefile.ReplaceRegular(snapshot, expected); err != nil {
						return err
					}
				}
				quiet.record(r, "VLC interface", "saved", "Captured native interface style; audio device excluded", snapshot)
				return nil
			}
			style, _, err := vlcStyle(currentIntent, "")
			if err != nil || style == "" || string(currentIntent) != fmt.Sprintf("[macosx]\n%s=%s\n", vlcStyleKey, style) {
				return errors.New("invalid VLC interface snapshot")
			}
			_, merged, err := vlcStyle(current, style)
			if err != nil {
				return err
			}
			if !bytes.Equal(merged, current) {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
					return err
				}
				if err := closed(ctx, "VLC"); err != nil {
					return err
				}
				if _, err := plainSettingsPath(a.Home, "Library/Preferences/org.videolan.vlc/vlcrc"); err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(path, merged); err != nil {
					return err
				}
			}
			verified, err := safefile.ReadBounded(path, 1<<20)
			if err != nil || !bytes.Equal(verified, merged) {
				return errors.New("could not verify VLC interface preference; retry app settings")
			}
			quiet.record(r, "VLC interface", "verified", "Interface style read back; unrelated settings preserved", path)
			return nil
		})
	})
}
