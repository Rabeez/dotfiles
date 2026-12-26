package recovery

import (
	"context"
	"dotbackup/internal/registry"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"dotbackup/internal/safefile"
)

var extensionID = regexp.MustCompile(`^[a-p]{32}$`)

const heliumStore = "https://chromewebstore.google.com/detail/"

type heliumExtension struct {
	Name     string   `json:"name"`
	ID       string   `json:"id"`
	WebStore string   `json:"webStore,omitempty"`
	Source   string   `json:"source"`
	Theme    bool     `json:"theme,omitempty"`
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
			if !validExport(n, raw) {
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
		_, out.Theme = get(item, "manifest.theme")
		if item["location"] == json.Number("5") || item["location"] == json.Number("10") {
			out.Source = "bundled"
		}
		if item["from_webstore"] == true {
			out.WebStore = heliumStore + id
			out.Source = "web-store"
		}
		for _, file := range files {
			if !exportName(file.Name()) || !file.Type().IsRegular() {
				return fmt.Errorf("unexpected archived export for %s", id)
			}
			if !known[file.Name()] {
				raw, err := safefile.ReadBounded(filepath.Join(dst, file.Name()), 32<<20)
				if err != nil || !validExport(file.Name(), raw) {
					return fmt.Errorf("invalid archived settings for %s", id)
				}
				total += int64(len(raw))
				if total > 96<<20 {
					return errors.New("Helium export batch is too large")
				}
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

func validExport(name string, raw []byte) bool {
	return len(raw) > 0 && (!strings.EqualFold(filepath.Ext(name), ".json") || json.Valid(raw))
}

func readHeliumExtensions(ctx context.Context, dir string) ([]heliumExtension, error) {
	root, err := plainSettingsPath(dir, "helium-extensions")
	if err != nil {
		return nil, err
	}
	raw, err := safefile.ReadBounded(filepath.Join(root, "manifest.json"), 256<<10)
	if err != nil {
		return nil, fmt.Errorf("read Helium extension manifest: %w", err)
	}
	var entries []heliumExtension
	if registry.DecodeStrictJSON(raw, &entries) != nil || len(entries) == 0 {
		return nil, errors.New("invalid or empty Helium extension manifest")
	}
	seen := map[string]bool{}
	var total int64
	for _, ext := range entries {
		if !extensionID.MatchString(ext.ID) || seen[ext.ID] || len(ext.Name) > 160 || !registry.SafeText(ext.Name) || ext.Exports == nil {
			return nil, errors.New("invalid name, ID or exports in Helium extension manifest")
		}
		seen[ext.ID] = true
		switch ext.Source {
		case "web-store":
			if ext.WebStore != heliumStore+ext.ID {
				return nil, errors.New("invalid Helium Web Store link")
			}
		case "bundled", "external":
			if ext.WebStore != "" {
				return nil, errors.New("unexpected store link for a non-store extension")
			}
		default:
			return nil, errors.New("unknown Helium extension source")
		}
		names := map[string]bool{}
		for _, rel := range ext.Exports {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			prefix, name, ok := strings.Cut(rel, "/")
			if !ok || prefix != ext.ID || !exportName(name) || names[strings.ToLower(name)] {
				return nil, errors.New("invalid or duplicate Helium export path")
			}
			names[strings.ToLower(name)] = true
			path, err := plainSettingsPath(root, rel)
			if err != nil {
				return nil, err
			}
			raw, err := safefile.ReadBounded(path, 32<<20)
			if err != nil || !validExport(name, raw) {
				return nil, fmt.Errorf("missing or invalid Helium export for %s", ext.ID)
			}
			total += int64(len(raw))
			if total > 96<<20 {
				return nil, errors.New("Helium export batch is too large")
			}
		}
	}
	return entries, nil
}

func readLiveHeliumExtensions(profile string) (map[string]any, error) {
	result := map[string]any{}
	var available bool
	for _, name := range []string{"Preferences", "Secure Preferences"} {
		doc, raw, err := optionalJSON(filepath.Join(profile, name))
		if err != nil {
			return nil, fmt.Errorf("read Helium %s: %w", name, err)
		}
		if name == "Secure Preferences" && raw != nil {
			available = true
		}
		if settings, ok := get(doc, "extensions.settings"); ok {
			entries, ok := settings.(map[string]any)
			if !ok {
				return nil, errors.New("invalid Helium extension inventory")
			}
			for id, item := range entries {
				result[id] = item
			}
		}
	}
	if !available {
		return nil, errors.New("initialize the Helium profile before using extension recovery")
	}
	return result, nil
}

func (a App) browserExtensions(ctx context.Context, op, dir, profile string, entries []heliumExtension, openStores bool, r *report) error {
	active, err := readLiveHeliumExtensions(profile)
	if err != nil {
		return err
	}
	manifest := filepath.Join(dir, "helium-extensions", "manifest.json")
	if op == "backup" {
		if err := a.heliumExports(ctx, dir, active); err != nil {
			return err
		}
		if _, err := readHeliumExtensions(ctx, dir); err != nil {
			return err
		}
		a.record(r, "Helium extension manifest", "verified", "Installed inventory and reviewed exports only", manifest)
		return nil
	}
	a.record(r, "Helium extension manifest", "verified", "Sources and linked exports checked; no extension state was copied", manifest)
	var stores []string
	for _, ext := range entries {
		if ext.Theme {
			continue
		} // Appearance is owned by the global theme switcher.
		if _, ok := active[ext.ID]; ok {
			a.record(r, ext.Name, "unchanged", "Already registered in the selected Helium profile", "")
		} else {
			switch ext.Source {
			case "bundled":
				a.record(r, ext.Name, "manual", "Bundled but not detected; check your Helium build and settings", "")
			case "web-store":
				a.record(r, ext.Name, "manual", "Approve the install in the Helium Web Store", ext.WebStore)
				stores = append(stores, ext.WebStore)
			default:
				a.record(r, ext.Name, "manual", "Reinstall from its original trusted source ("+ext.ID+")", "")
			}
		}
		for _, rel := range ext.Exports {
			a.record(r, ext.Name, "manual", "Import through the extension's own settings after installation", filepath.Join(dir, "helium-extensions", rel))
		}
	}
	if openStores && len(stores) > 0 {
		args := append([]string{"-a", "Helium", "--args", "--profile-directory=" + filepath.Base(profile)}, stores...)
		// Launching an already running browser with --args may land in the wrong profile.
		if err := closed(ctx, "Helium"); err != nil {
			return err
		}
		if _, err := commandOutput(ctx, "/usr/bin/open", nil, 4096, args...); err != nil {
			return errors.New("could not open the Helium Web Store listings; use the links above")
		}
		a.record(r, "Helium Web Store", "applied", "Opened missing listings in the selected profile; approval remains in Helium", "")
	}
	return nil
}
