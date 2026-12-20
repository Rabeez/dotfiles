package recovery

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"strings"

	"howett.net/plist"

	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

const snapshotLimit = 32 << 20
const portableHome = "/__DOTFILES_HOME__"
const sharedFavorites = "Library/Application Support/com.apple.sharedfilelist"

var favoriteName = regexp.MustCompile(`^com\.apple\.LSSharedFileList\.FavoriteItems\.sfl[234]$`)

func decodePlist(raw []byte) (map[string]any, error) {
	var p map[string]any
	if _, e := plist.Unmarshal(raw, &p); e != nil || p == nil {
		return nil, errors.New("invalid preference plist dictionary")
	}
	return p, nil
}
func loadDefaults(ctx context.Context, bin, domain string) (map[string]any, []byte, error) {
	raw, e := commandOutput(ctx, bin, nil, snapshotLimit, "export", domain, "-")
	if e != nil {
		return nil, nil, e
	}
	p, e := decodePlist(raw)
	return p, raw, e
}
func savePlist(path string, value any) error {
	raw, e := plist.MarshalIndent(value, plist.XMLFormat, "\t")
	if e != nil {
		return e
	}
	return safefile.WriteAtomic(path, raw)
}
func rebasePreference(value any, old, home string) any {
	switch v := value.(type) {
	case string:
		encoded := func(s string) string { return "file://" + (&url.URL{Path: s}).EscapedPath() }
		for _, p := range [][2]string{{old, home}, {encoded(old), encoded(home)}} {
			if v == p[0] || strings.HasPrefix(v, p[0]+"/") {
				return p[1] + v[len(p[0]):]
			}
		}
	case []any:
		ls := make([]any, len(v))
		for i, x := range v {
			ls[i] = rebasePreference(x, old, home)
		}
		return ls
	case map[string]any:
		m := make(map[string]any, len(v))
		for k, x := range v {
			m[k] = rebasePreference(x, old, home)
		}
		return m
	}
	return value
}
func portablePreferences(domain string, p map[string]any, old, home string) map[string]any {
	selected := map[string]any{}
	keep := func(k string) {
		if v, ok := p[k]; ok {
			selected[k] = rebasePreference(v, old, home)
		}
	}
	for _, k := range strings.Fields(portableKeys[domain]) {
		keep(k)
	}
	for _, c := range curatedPreferences {
		if c.domain == domain {
			keep(c.key)
		}
	}
	if domain == "com.apple.controlcenter" {
		for k := range p {
			if strings.HasPrefix(k, "NSStatusItem Visible ") || strings.HasPrefix(k, "NSStatusItem VisibleCC ") || strings.HasPrefix(k, "NSStatusItem Preferred Position ") {
				keep(k)
			}
		}
	}
	if domain == "com.apple.finder" {
		keep("NSToolbar Configuration Browser")
	}
	if domain == "com.apple.Terminal" {
		keep("Default Window Settings")
		keep("Startup Window Settings")
		if profiles, ok := p["Window Settings"].(map[string]any); ok {
			out := map[string]any{}
			for name, raw := range profiles {
				if profile, ok := raw.(map[string]any); ok {
					clean := map[string]any{}
					for _, key := range strings.Fields(terminalProfileKeys) {
						if v, ok := profile[key]; ok {
							clean[key] = v
						}
					}
					if len(clean) > 0 {
						out[name] = clean
					}
				}
			}
			if len(out) > 0 {
				selected["Window Settings"] = out
			}
		}
	}
	return selected
}
func repoDataDir(repo, rel string) (string, error) {
	root, e := filepath.EvalSymlinks(repo)
	if e != nil {
		return "", e
	}
	dir := filepath.Join(root, rel)
	resolved, e := filepath.EvalSymlinks(dir)
	if e != nil || resolved != dir || !regularDir(dir) {
		return "", errors.New("backup inventory directory is missing or redirected")
	}
	return dir, nil
}
func macMajor(ctx context.Context) (string, error) {
	raw, e := commandOutput(ctx, "sw_vers", nil, 1024, "-productVersion")
	if e != nil {
		return "", e
	}
	major, _, _ := strings.Cut(strings.TrimSpace(string(raw)), ".")
	if major == "" {
		return "", errors.New("macOS version unavailable")
	}
	return major, nil
}
func (a App) preferences(ctx context.Context, op string, t registry.Target, r *report) error {
	if runtime.GOOS != "darwin" || os.Getuid() == 0 {
		return errors.New("macOS preferences require a non-root macOS login user")
	}
	bin, e := exec.LookPath("defaults")
	if e != nil {
		return errors.New("macOS defaults tool unavailable")
	}
	dir, e := repoDataDir(a.Repo, t.Source)
	if e != nil {
		return e
	}
	if op == "backup" {
		return errors.Join(a.capturePreferences(ctx, bin, dir, r), a.powerSettings(ctx, op, dir, r), a.screensaver(ctx, op, dir, r), a.controlCenterHostSettings(ctx, op, dir, r))
	}
	if err := a.restorePreferences(ctx, bin, dir, r); err != nil {
		return err
	}
	return errors.Join(a.powerSettings(ctx, op, dir, r), a.screensaver(ctx, op, dir, r), a.controlCenterHostSettings(ctx, op, dir, r))
}
func (a App) capturePreferences(ctx context.Context, bin, dir string, r *report) error {
	failures := 0
	if err := a.counted(r, "Capturing portable macOS preferences", len(preferenceDomains)+1, func(a App, next func(string)) error {
		for _, d := range preferenceDomains {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			next(d)
			path := filepath.Join(dir, d+".plist")
			p, _, e := loadDefaults(ctx, bin, d)
			if e == nil {
				e = savePlist(path, portablePreferences(d, p, a.Home, portableHome))
			}
			if e != nil {
				failures++
				a.record(r, d, "failed", a.localCause(e)+"; previous capture retained", path)
			} else {
				a.record(r, d, "saved", "Allowlisted keys only", path)
			}
		}
		next("Finder favorites")
		favoriteDir := filepath.Join(a.Home, sharedFavorites)
		for _, suffix := range []string{"4", "3", "2"} {
			name := "com.apple.LSSharedFileList.FavoriteItems.sfl" + suffix
			data, e := safefile.ReadBounded(filepath.Join(favoriteDir, name), snapshotLimit)
			if errors.Is(e, fs.ErrNotExist) {
				continue
			}
			var opaque any
			if e == nil {
				_, e = plist.Unmarshal(data, &opaque)
			}
			var major string
			if e == nil {
				major, e = macMajor(ctx)
			}
			snapshot := filepath.Join(dir, "finder-favorites.plist")
			if e == nil {
				e = savePlist(snapshot, map[string]any{"home": a.Home, "major": major, "name": name, "data": data})
			}
			if e != nil {
				failures++
				a.record(r, "Finder favorites", "failed", a.localCause(e)+"; previous private archive retained", "")
			} else {
				a.record(r, "Finder favorites", "saved", "Private same-home, same-major-version archive", snapshot)
			}
			break
		}
		return ctx.Err()
	}); err != nil {
		return err
	}
	if failures > 0 {
		return errors.New("one or more preference captures failed")
	}
	return nil
}
func readFavorites(dir, home, major string) (string, []byte, error) {
	raw, e := safefile.ReadPrivate(filepath.Join(dir, "finder-favorites.plist"), snapshotLimit)
	if errors.Is(e, fs.ErrNotExist) {
		return "", nil, nil
	}
	if e != nil {
		return "", nil, e
	}
	data, e := decodePlist(raw)
	if e != nil {
		return "", nil, e
	}
	name, n := data["name"].(string)
	blob, b := data["data"].([]byte)
	savedHome, h := data["home"].(string)
	savedMajor, m := data["major"].(string)
	if !n || !b || !h || !m || !favoriteName.MatchString(name) {
		return "", nil, errors.New("invalid Finder favorites archive")
	}
	if savedHome != home || savedMajor != major {
		return "", nil, nil
	}
	var opaque any
	if _, e = plist.Unmarshal(blob, &opaque); e != nil {
		return "", nil, errors.New("invalid Finder favorites data")
	}
	return name, blob, nil
}
func (a App) restorePreferences(ctx context.Context, bin, dir string, r *report) error {
	rollbackRoot := filepath.Join(a.Home, ".local/state/dotfiles/mac-restore")
	if e := os.MkdirAll(rollbackRoot, 0700); e != nil {
		return errors.New("cannot create rollback root")
	}
	rollback, e := os.MkdirTemp(rollbackRoot, "rollback.")
	if e != nil {
		return errors.New("cannot create rollback directory")
	}
	a.record(r, "rollback inputs", "staging", "No preferences change until staging completes", rollback)
	raw, e := commandOutput(ctx, bin, nil, snapshotLimit, "domains")
	if e != nil {
		return errors.New("could not enumerate preference domains")
	}
	existing := map[string]bool{}
	for _, d := range strings.Split(string(raw), ",") {
		existing[strings.TrimSpace(d)] = true
	}
	work, e := os.MkdirTemp("", "dotbackup-prefs-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(work)
	selected := map[string]map[string]any{}
	var absent []string
	captured := map[string]bool{}
	if err := a.counted(r, "Staging preference rollback and validating saved plists", len(preferenceDomains), func(a App, next func(string)) error {
		for _, domain := range preferenceDomains {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			next(domain)
			_, data, e := loadDefaults(ctx, bin, domain)
			if e == nil {
				if e = os.WriteFile(filepath.Join(rollback, domain+".plist"), data, 0600); e != nil {
					return e
				}
				captured[domain] = true
			} else if existing[domain] || domain == "NSGlobalDomain" {
				return fmt.Errorf("could not stage rollback for %s; no preferences applied: %s", domain, a.localCause(e))
			} else {
				absent = append(absent, domain)
			}
			saved, e := safefile.ReadBounded(filepath.Join(dir, domain+".plist"), snapshotLimit)
			if errors.Is(e, fs.ErrNotExist) {
				continue
			}
			if e != nil {
				return e
			}
			p, e := decodePlist(saved)
			if e != nil {
				return fmt.Errorf("invalid %s snapshot; no preferences applied", domain)
			}
			selected[domain] = portablePreferences(domain, p, portableHome, a.Home)
		}
		return ctx.Err()
	}); err != nil {
		return err
	}
	if e := os.WriteFile(filepath.Join(rollback, "absent-domains.txt"), []byte(strings.Join(absent, "\n")+"\n"), 0600); e != nil {
		return e
	}
	favoriteDir := filepath.Join(a.Home, sharedFavorites)
	var name string
	var favorites []byte
	if _, e = os.Lstat(filepath.Join(dir, "finder-favorites.plist")); !errors.Is(e, fs.ErrNotExist) {
		major, e := macMajor(ctx)
		if e != nil {
			return e
		}
		name, favorites, e = readFavorites(dir, a.Home, major)
		if e != nil {
			return e
		}
	}
	if name != "" {
		old, e := safefile.ReadBounded(filepath.Join(favoriteDir, name), snapshotLimit)
		switch {
		case e == nil:
			e = os.WriteFile(filepath.Join(rollback, name), old, 0600)
		case errors.Is(e, fs.ErrNotExist):
			e = os.WriteFile(filepath.Join(rollback, "absent-finder-favorites.txt"), []byte(name+"\n"), 0600)
		}
		if e != nil {
			return e
		}
	} else {
		a.record(r, "Finder favorites", "manual", "No compatible archive; re-pin folders if needed", "")
	}
	a.record(r, "rollback inputs", "saved", "Same Mac only; includes absent domains", rollback)
	failures := 0
	total := len(curatedPreferences) + 2
	for _, p := range selected {
		if len(p) > 0 {
			total++
		}
	}
	if name != "" {
		total++
	}
	if err := a.counted(r, "Applying macOS preferences", total, func(a App, next func(string)) error {
		fail := func(name, why string) { failures++; a.record(r, name, "failed", why, rollback) }
		screenshotDefault := filepath.Join(a.Home, "Pictures/Screenshots")
		for _, c := range curatedPreferences {
			next(c.domain + " · " + c.key)
			if ctx.Err() != nil {
				return ctx.Err()
			}
			value := c.value
			if c.domain == "com.apple.screencapture" && c.key == "location" {
				value = screenshotDefault
			}
			if _, e := commandOutput(ctx, bin, nil, 4096, "write", c.domain, c.key, c.kind, value); e != nil {
				fail(c.domain+" "+c.key, a.localCause(e))
			}
		}
		for _, d := range preferenceDomains {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if len(selected[d]) == 0 {
				continue
			}
			next(d)
			p, _, e := loadDefaults(ctx, bin, d)
			if e != nil {
				// A read failure only means absence when a fresh enumeration confirms it.
				current, readErr := commandOutput(ctx, bin, nil, snapshotLimit, "domains")
				now := strings.Split(strings.ReplaceAll(strings.TrimSpace(string(current)), ", ", ","), ",")
				if captured[d] || readErr != nil || strings.Contains(","+strings.Join(now, ",")+",", ","+d+",") {
					fail(d, "Could not read current domain for merge")
					continue
				}
				p = map[string]any{}
			}
			for k, v := range selected[d] {
				if d == "com.apple.Terminal" && k == "Window Settings" {
					mergeSettings(p, map[string]any{k: v})
				} else {
					p[k] = v
				}
			}
			path := filepath.Join(work, d+".plist")
			e = savePlist(path, p)
			if e == nil {
				_, e = commandOutput(ctx, bin, nil, 4096, "import", d, path)
			}
			if e != nil {
				fail(d, a.localCause(e)+"; inspect same-Mac rollback")
			} else {
				applied, _, err := loadDefaults(ctx, bin, d)
				if err != nil || !reflect.DeepEqual(applied, p) {
					fail(d, "Could not verify preferences after import; inspect rollback and retry")
				} else {
					a.record(r, d, "verified", "Captured keys read back; unrelated values retained", "")
				}
			}
		}
		next("Screenshot directory")
		raw, e = commandOutput(ctx, bin, nil, 4096, "read", "com.apple.screencapture", "location")
		location := strings.TrimSuffix(string(raw), "\n")
		switch {
		case e == nil && strings.HasPrefix(location, a.Home+"/") && filepath.Clean(location) == location:
			if e := os.MkdirAll(location, 0755); e != nil {
				fail("Screenshot directory", "Could not create captured directory")
			}
		case e != nil || !regularDir(location):
			if e := os.MkdirAll(screenshotDefault, 0755); e != nil {
				fail("Screenshot directory", "Could not create fallback directory")
			} else if _, e := commandOutput(ctx, bin, nil, 4096, "write", "com.apple.screencapture", "location", "-string", screenshotDefault); e != nil {
				fail("Screenshot directory", "Could not apply fallback path")
			}
		}
		if name != "" {
			next("Finder favorites")
			e := os.MkdirAll(favoriteDir, 0700)
			if e == nil {
				e = safefile.ReplaceRegular(filepath.Join(favoriteDir, name), favorites)
			}
			if e != nil {
				fail("Finder favorites", "Restore failed; rollback retained")
			} else {
				_, _ = commandOutput(ctx, "killall", nil, 4096, "sharedfilelistd")
				a.record(r, "Finder favorites", "applied", "Same-home, same-major-version archive", "")
			}
		}
		next("Refreshing macOS services")
		for _, proc := range []string{"Dock", "Finder", "SystemUIServer"} {
			_, _ = commandOutput(ctx, "killall", nil, 4096, proc)
		}
		return ctx.Err()
	}); err != nil {
		return err
	}
	if failures > 0 {
		return errors.New("preference restore incomplete; changes may have been applied; rollback inputs retained")
	}
	return nil
}
