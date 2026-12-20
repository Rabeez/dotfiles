package recovery

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"dotbackup/internal/safefile"
)

var calibreNativeFiles = []string{
	"conversion/heuristics.py", "conversion/look_and_feel.py", "conversion/page_setup.py", "conversion/search_and_replace.py", "conversion/structure_detection.py", "conversion/toc.py",
	"server-custom-list-template.json", "plugins/KOReader Sync.json",
}
var calibrePlugins = []string{"Apple Books covers", "Hardcover", "Kindle hi-res covers", "KOReader Sync"}

func validateCalibreAsset(name string, raw []byte) error {
	if filepath.Ext(name) == ".zip" {
		z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if err != nil || len(z.File) == 0 || len(z.File) > 2000 {
			return errors.New("invalid calibre plugin archive")
		}
		var total uint64
		for _, file := range z.File {
			n := strings.TrimSuffix(file.Name, "/")
			if !fs.ValidPath(n) || n == "." || strings.Contains(n, "\\") || file.Mode()&os.ModeSymlink != 0 || file.UncompressedSize64 > 16<<20 {
				return errors.New("unsafe calibre plugin entry")
			}
			total += file.UncompressedSize64
			if total > 64<<20 {
				return errors.New("calibre plugin archive is too large when extracted")
			}
		}
		return nil
	}
	if !json.Valid(bytes.TrimPrefix(raw, []byte("json:"))) {
		return errors.New("invalid calibre native settings file")
	}
	for _, token := range []string{"/Users/", "/Volumes/", "file://"} {
		if bytes.Contains(raw, []byte(token)) {
			return errors.New("calibre asset contains a machine-local path")
		}
	}
	return nil
}

func (a App) calibreAssets(ctx context.Context, op string, r *report) error {
	repo, err := filepath.EvalSymlinks(a.Repo)
	if err != nil {
		return err
	}
	const source = ".config/calibre"
	const target = "Library/Preferences/calibre"
	root, err := plainSettingsPath(repo, source)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(root); errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	if op == "restore" && !a.desktopInstalled("calibre") {
		return errors.New("tracked plugins and templates require calibre")
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking calibre plugins and templates", func() error {
			names := append([]string(nil), calibreNativeFiles...)
			for _, name := range calibrePlugins {
				names = append(names, filepath.Join("plugins", name+".zip"))
			}
			type update struct {
				path string
				raw  []byte
			}
			var plan []update
			for _, name := range names {
				src, err := plainSettingsPath(repo, filepath.Join(source, name))
				if err != nil {
					return err
				}
				dst, err := plainSettingsPath(a.Home, filepath.Join(target, name))
				if err != nil {
					return err
				}
				saved, err := safefile.ReadBounded(src, 8<<20)
				if err != nil {
					return fmt.Errorf("read tracked calibre asset %s: %w", name, err)
				}
				if err := validateCalibreAsset(name, saved); err != nil {
					return fmt.Errorf("validate calibre asset %s: %w", name, err)
				}
				current, err := safefile.ReadBounded(dst, 8<<20)
				if err != nil && !errors.Is(err, fs.ErrNotExist) {
					return err
				}
				if !bytes.Equal(current, saved) {
					plan = append(plan, update{dst, saved})
				}
			}
			if op == "backup" {
				if len(plan) > 0 {
					return fmt.Errorf("%d calibre files differ from .config/calibre; review and update the native dotfiles", len(plan))
				}
				quiet.record(r, "calibre native assets", "unchanged", "Tracked plugin, conversion and template files match", root)
				return nil
			}
			for _, proc := range []string{"calibre", "ebook-viewer", "ebook-edit"} {
				if err := closed(ctx, proc); err != nil {
					return err
				}
			}
			registry, err := plainSettingsPath(a.Home, filepath.Join(target, "customize.py.json"))
			if err != nil {
				return err
			}
			data, _, err := optionalJSON(registry)
			if err != nil {
				return err
			}
			plugins := map[string]any{}
			if old, ok := data["plugins"]; ok {
				var valid bool
				plugins, valid = old.(map[string]any)
				if !valid {
					return errors.New("invalid calibre plugin registry")
				}
			}
			changed := false
			for _, name := range calibrePlugins {
				path := filepath.Join(a.Home, target, "plugins", name+".zip")
				if plugins[name] != path {
					plugins[name] = path
					changed = true
				}
			}
			if changed {
				data["plugins"] = plugins
				raw, err := json.MarshalIndent(data, "", "  ")
				if err != nil {
					return err
				}
				plan = append(plan, update{registry, append(raw, '\n')})
			}
			for _, step := range plan {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := os.MkdirAll(filepath.Dir(step.path), 0700); err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(step.path, step.raw); err != nil {
					return err
				}
				got, err := safefile.ReadBounded(step.path, 8<<20)
				if err != nil || !bytes.Equal(got, step.raw) {
					return errors.New("could not verify calibre native asset; retry app settings")
				}
			}
			quiet.record(r, "calibre native assets", "verified", "Plugin archives, registration, conversion presets and templates reconciled", root)
			return nil
		})
	})
}
