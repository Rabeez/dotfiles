package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"dotbackup/internal/safefile"
)

// Omit vault location, deletion policy, launch-at-login and all runtime state.
var paneKeys = strings.Fields("accent appearance dismissMode footerCount hideFromScreenCapture markdownTheme noteOrder shortcuts showDockIcon showMenuBarIcon showOnEverySpace summonHotkey textSize translucentPanes")

func panePortable(data map[string]any) map[string]any {
	out := map[string]any{}
	for _, key := range paneKeys {
		if v, ok := data[key]; ok {
			out[key] = v
		}
	}
	return out
}
func (a App) paneSettings(ctx context.Context, op, dir string, r *report) error {
	live := filepath.Join(a.Home, "Library/Application Support/Pane")
	saved := filepath.Join(dir, "pane")
	src, dst := live, saved
	if op == "restore" {
		if !a.desktopInstalled("Pane") {
			if _, err := os.Lstat(filepath.Join(saved, "settings.json")); !errors.Is(err, fs.ErrNotExist) {
				return errors.New("saved settings require Pane; install it and retry app settings")
			}
			return nil
		}
		src, dst = saved, live
	}
	raw, err := readRegularSettings(filepath.Join(src, "settings.json"))
	if errors.Is(err, fs.ErrNotExist) {
		a.record(r, "Pane", "skipped", "No source settings; previous files retained", src)
		return nil
	}
	if err != nil {
		return err
	}
	data, _, err := decodeAppJSON(raw)
	if err != nil {
		return err
	}
	selected := panePortable(data)
	if len(selected) == 0 {
		return errors.New("Pane preferences have no portable keys")
	}
	type theme struct {
		path string
		data []byte
	}
	var themes []theme
	entries, err := os.ReadDir(filepath.Join(src, "Themes"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if !strings.EqualFold(filepath.Ext(name), ".css") {
			continue
		}
		source := filepath.Join(src, "Themes", name)
		// Some installations link the tracked Catppuccin theme into Pane. Only
		// follow that known link; other symlinks might point at private files.
		if entry.Type()&os.ModeSymlink != 0 {
			expected := filepath.Join(a.Repo, ".config/pane/Catppuccin.css")
			if name != "Catppuccin.css" {
				continue
			}
			if create, err := checkLink(source, expected); err != nil || create {
				continue
			}
			source = expected
		}
		css, err := readRegularSettings(source)
		if err != nil {
			return err
		}
		if len(css) > 1<<20 {
			return errors.New("Pane theme exceeds size limit")
		}
		target := filepath.Join(dst, "Themes", name)
		if op == "restore" && name == "Catppuccin.css" {
			if _, err := os.Readlink(target); err == nil {
				if create, err := checkLink(target, filepath.Join(a.Repo, ".config/pane/Catppuccin.css")); err == nil && !create {
					continue
				}
			}
		}
		prior, err := readRegularSettings(target)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if !bytes.Equal(css, prior) {
			themes = append(themes, theme{target, css})
		}
	}
	path := filepath.Join(dst, "settings.json")
	current, prior, err := optionalJSON(path)
	if err != nil {
		return err
	}
	if op == "restore" {
		for k, v := range selected {
			current[k] = v
		}
		selected = current
	}
	actual, err := json.MarshalIndent(selected, "", "  ")
	if err != nil {
		return err
	}
	actual = append(actual, '\n')
	if err := ctx.Err(); err != nil {
		return err
	}
	if op == "restore" {
		if err := closed(ctx, "Pane"); err != nil {
			return err
		}
	}
	if len(themes) > 0 {
		themeDir := filepath.Join(dst, "Themes")
		if st, err := os.Lstat(themeDir); err == nil && !st.IsDir() {
			return errors.New("refusing redirected Pane theme directory")
		}
		if err := os.MkdirAll(themeDir, 0700); err != nil {
			return err
		}
		for _, t := range themes {
			if err := safefile.ReplaceRegular(t.path, t.data); err != nil {
				return err
			}
		}
	}
	if !bytes.Equal(actual, prior) {
		if err := os.MkdirAll(dst, 0700); err != nil {
			return err
		}
		if err := safefile.ReplaceRegular(path, actual); err != nil {
			return err
		}
	}
	status := "saved"
	if op == "restore" {
		status = "applied"
	}
	a.record(r, "Pane", status, "Portable preferences and custom CSS; vault and notes excluded", dst)
	return nil
}
