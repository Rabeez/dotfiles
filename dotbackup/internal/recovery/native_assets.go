package recovery

import (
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

// Check all existing ancestors before reading or creating a managed file.
func plainSettingsPath(root, rel string) (string, error) {
	if !filepath.IsLocal(rel) {
		return "", errors.New("invalid relative settings path")
	}
	resolved, err := filepath.EvalSymlinks(root)
	if err != nil || resolved != root {
		return "", errors.New("settings root unavailable or redirected")
	}
	path := root
	for _, name := range strings.Split(rel, string(filepath.Separator)) {
		path = filepath.Join(path, name)
		st, err := os.Lstat(path)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		if st.Mode()&os.ModeSymlink != 0 {
			return "", errors.New("refusing redirected settings path")
		}
	}
	return path, nil
}

var xcodeAssetKinds = map[string]map[string]bool{
	"KeyBindings":        {".idekeybindings": true},
	"FontAndColorThemes": {".xccolortheme": true, ".xcworkspacecolortheme": true},
}

func validateXcodeAsset(name string, raw []byte) error {
	// Workspace themes use JSON; regular editor themes and keymaps use plists.
	if filepath.Ext(name) == ".xcworkspacecolortheme" {
		var obj map[string]any
		if json.Unmarshal(raw, &obj) != nil || len(obj) == 0 {
			return errors.New("invalid Xcode workspace theme")
		}
	} else if obj, err := decodePlist(raw); err != nil || len(obj) == 0 {
		return errors.New("invalid Xcode settings asset")
	}
	for _, marker := range [][]byte{[]byte("/Users/"), []byte("file://"), []byte("/Volumes/")} {
		if bytes.Contains(raw, marker) {
			return errors.New("Xcode asset contains a machine-local reference")
		}
	}
	return nil
}

func (a App) xcodeAssets(ctx context.Context, op string, r *report) error {
	const source = ".config/xcode"
	const destination = "Library/Developer/Xcode/UserData"
	repo, err := filepath.EvalSymlinks(a.Repo)
	if err != nil {
		return err
	}
	root, err := plainSettingsPath(repo, source)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(root); errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	if op == "restore" && !a.desktopInstalled("Xcode") {
		return errors.New("tracked Xcode assets require Xcode; install it and retry app settings")
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking native Xcode settings files", func() error {
			type update struct {
				rel, path string
				raw       []byte
			}
			var changes []update
			for _, sub := range []string{"KeyBindings", "FontAndColorThemes"} {
				folder, err := plainSettingsPath(repo, filepath.Join(source, sub))
				if err != nil {
					return err
				}
				entries, err := os.ReadDir(folder)
				if err != nil {
					return err
				}
				if op == "backup" {
					liveFolder, err := plainSettingsPath(a.Home, filepath.Join(destination, sub))
					if err != nil {
						return err
					}
					liveEntries, err := os.ReadDir(liveFolder)
					if err != nil && !errors.Is(err, fs.ErrNotExist) {
						return err
					}
					for _, e := range liveEntries {
						if !xcodeAssetKinds[sub][filepath.Ext(e.Name())] {
							continue
						}
						if _, err := os.Lstat(filepath.Join(folder, e.Name())); errors.Is(err, fs.ErrNotExist) {
							return errors.New("new Xcode keymaps or themes are not in .config/xcode; review and track the native files")
						} else if err != nil {
							return err
						}
					}
				}
				for _, entry := range entries {
					name := entry.Name()
					if !xcodeAssetKinds[sub][filepath.Ext(name)] {
						continue
					}
					rel := filepath.Join(sub, name)
					tracked, err := safefile.ReadBounded(filepath.Join(folder, name), 128<<10)
					if err != nil {
						return err
					}
					if err := validateXcodeAsset(name, tracked); err != nil {
						return fmt.Errorf("validate %s: %w", rel, err)
					}
					path, err := plainSettingsPath(a.Home, filepath.Join(destination, rel))
					if err != nil {
						return err
					}
					live, err := safefile.ReadBounded(path, 128<<10)
					if err != nil && !errors.Is(err, fs.ErrNotExist) {
						return err
					}
					if !bytes.Equal(live, tracked) {
						changes = append(changes, update{rel, path, tracked})
					}
				}
			}
			if len(changes) == 0 {
				quiet.record(r, "Xcode native settings", "unchanged", "Tracked keymaps and themes already match", root)
				return nil
			}
			if op == "backup" {
				return fmt.Errorf("%d Xcode settings files differ from dotfiles; review the changes in Xcode UserData and update .config/xcode rather than creating a second copy", len(changes))
			}
			if err := closed(ctx, "Xcode"); err != nil {
				return err
			}
			for _, c := range changes {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := os.MkdirAll(filepath.Dir(c.path), 0700); err != nil {
					return err
				}
				if _, err := plainSettingsPath(a.Home, filepath.Join(destination, c.rel)); err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(c.path, c.raw); err != nil {
					return err
				}
				if got, err := safefile.ReadBounded(c.path, 128<<10); err != nil || !bytes.Equal(got, c.raw) {
					return errors.New("could not verify installed Xcode asset; retry app settings")
				}
			}
			quiet.record(r, "Xcode native settings", "verified", fmt.Sprintf("Installed and read back %d tracked keymaps and themes", len(changes)), filepath.Join(a.Home, destination))
			return nil
		})
	})
}
