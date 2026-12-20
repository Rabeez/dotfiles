package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"dotbackup/internal/safefile"
)

type heliumExtension struct {
	Name     string   `json:"name"`
	ID       string   `json:"id"`
	WebStore string   `json:"webStore,omitempty"`
	Source   string   `json:"source"`
	Exports  []string `json:"exports"`
}

// Only user-exported files from a dedicated inbox are copied. Never walk
// Downloads or browser storage, which can contain credentials and unrelated data.
func (a App) heliumExports(ctx context.Context, dir string, extensions map[string]any) error {
	root := filepath.Join(dir, "helium-extensions")
	inbox := "Library/Application Support/dotbackup/helium-exports"
	resolved, err := plainSettingsPath(dir, "helium-extensions")
	if err != nil {
		return err
	}
	root = resolved
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	var manifest []heliumExtension
	type exportWrite struct {
		path string
		raw  []byte
	}
	var writes []exportWrite
	var total int64
	for id, v := range extensions {
		item, ok := v.(map[string]any)
		if !ok || !extensionID.MatchString(id) {
			continue
		}
		name, _ := get(item, "manifest.name")
		label, ok := name.(string)
		if !ok {
			continue
		}
		if len(label) == 0 || len(label) > 160 || strings.ContainsAny(label, "\r\n\t") {
			return errors.New("missing or invalid Helium extension name")
		}
		src, err := plainSettingsPath(a.Home, filepath.Join(inbox, id))
		if err != nil {
			return err
		}
		dst, err := plainSettingsPath(root, id)
		if err != nil {
			return err
		}
		incoming, err := os.ReadDir(src)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		known := map[string]bool{}
		for _, file := range incoming {
			if err := ctx.Err(); err != nil {
				return err
			}
			n := file.Name()
			if !exportName(n) || !file.Type().IsRegular() {
				return fmt.Errorf("unsupported export filename for %s", id)
			}
			safe, err := plainSettingsPath(src, n)
			if err != nil {
				return err
			}
			raw, err := safefile.ReadBounded(safe, 32<<20)
			if err != nil {
				return err
			}
			if len(raw) == 0 || (strings.HasSuffix(strings.ToLower(n), ".json") && !json.Valid(raw)) {
				return fmt.Errorf("invalid exported settings for %s", id)
			}
			total += int64(len(raw))
			if total > 96<<20 {
				return errors.New("Helium export batch is too large")
			}
			known[n] = true
			writes = append(writes, exportWrite{filepath.Join(dst, n), raw})
		}
		files, err := os.ReadDir(dst)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		out := heliumExtension{Name: label, ID: id, Exports: []string{}, Source: "external"}
		if item["location"] == json.Number("5") || item["location"] == json.Number("10") {
			out.Source = "bundled"
		}
		if item["from_webstore"] == true {
			out.WebStore = "https://chromewebstore.google.com/detail/" + id
			out.Source = "web-store"
		}
		for _, file := range files {
			if !exportName(file.Name()) || !file.Type().IsRegular() {
				return fmt.Errorf("unexpected archived export for %s", id)
			}
			known[file.Name()] = true
		}
		for name := range known {
			out.Exports = append(out.Exports, filepath.ToSlash(filepath.Join(id, name)))
		}
		sort.Strings(out.Exports)
		manifest = append(manifest, out)
	}
	if len(manifest) == 0 {
		return errors.New("no named Helium extensions found; retained previous manifest")
	}
	sort.Slice(manifest, func(i, j int) bool {
		return manifest[i].Name < manifest[j].Name || manifest[i].Name == manifest[j].Name && manifest[i].ID < manifest[j].ID
	})
	raw, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return err
	}
	for _, work := range writes {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(work.path), 0700); err != nil {
			return err
		}
		if err := safefile.ReplaceRegular(work.path, work.raw); err != nil {
			return fmt.Errorf("export copy was incomplete; retry backup: %w", err)
		}
	}
	return safefile.ReplaceRegular(filepath.Join(root, "manifest.json"), append(raw, '\n'))
}

func exportName(s string) bool {
	if !filepath.IsLocal(s) || filepath.Base(s) != s || len(s) > 150 || strings.HasPrefix(s, ".") || strings.ContainsAny(s, "\r\n\t\\") {
		return false
	}
	switch strings.ToLower(filepath.Ext(s)) {
	case ".json", ".xml", ".txt", ".zip", ".xbel", ".csv", ".html", ".opml", ".cfg", ".ini", ".yaml", ".yml", ".backup":
		return true
	}
	return false
}
