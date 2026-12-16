package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"

	"dotbackup/internal/safefile"
)

const heliumDomain = "net.imput.helium"

var extensionID = regexp.MustCompile(`^[a-p]{32}$`)
var heliumMAC = map[string]string{"SUEnableAutomaticChecks": "bool", "SUAutomaticallyUpdate": "bool", "NSUserKeyEquivalents": "dict"}
var catppuccinIDs = []string{"maliigfbfppgdnpehanjabbgpokcejlh", "bkkmolkhemgaeaeggcmfbghljjjoofoh", "jhjnalhegpceacdhbplhnakmkdliaddd"}

const catppuccinRecipe = "catppuccin-auto-mocha-latte"

func closed(ctx context.Context, name string) error {
	e := exec.CommandContext(ctx, "pgrep", "-u", strconv.Itoa(os.Getuid()), "-x", name).Run()
	if e == nil {
		return fmt.Errorf("quit %s completely before applying settings", name)
	}
	var exit *exec.ExitError
	if errors.As(e, &exit) && exit.ExitCode() == 1 {
		return nil
	}
	return fmt.Errorf("could not verify %s is closed", name)
}
func optionalJSON(path string) (map[string]any, []byte, error) {
	if s, e := os.Lstat(path); e == nil && !s.Mode().IsRegular() {
		return nil, nil, errors.New("refusing to read redirected app settings")
	}
	raw, e := safefile.ReadBounded(path, snapshotLimit)
	if errors.Is(e, fs.ErrNotExist) {
		return map[string]any{}, nil, nil
	}
	if e != nil {
		return nil, nil, e
	}
	return decodeAppJSON(raw)
}
func decodeAppJSON(raw []byte) (map[string]any, []byte, error) {
	var data map[string]any
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if d.Decode(&data) != nil || data == nil || !json.Valid(raw) {
		return nil, nil, errors.New("invalid app settings JSON")
	}
	return data, raw, nil
}
func get(m map[string]any, path string) (any, bool) {
	var n any = m
	for _, k := range strings.Split(path, ".") {
		node, ok := n.(map[string]any)
		if !ok {
			return nil, false
		}
		n, ok = node[k]
		if !ok {
			return nil, false
		}
	}
	return n, true
}
func set(m map[string]any, path string, value any) {
	keys := strings.Split(path, ".")
	for _, k := range keys[:len(keys)-1] {
		child, ok := m[k].(map[string]any)
		if !ok {
			child = map[string]any{}
			m[k] = child
		}
		m = child
	}
	m[keys[len(keys)-1]] = value
}
func unset(m map[string]any, path, key string) {
	v, _ := get(m, path)
	if child, ok := v.(map[string]any); ok {
		delete(child, key)
	}
}
func selectSettings(m map[string]any, policy map[string]string) (map[string]any, error) {
	result := map[string]any{}
	for k, kind := range policy {
		v, ok := get(m, k)
		if !ok {
			continue
		}
		valid := false
		switch kind {
		case "bool":
			_, valid = v.(bool)
		case "str":
			_, valid = v.(string)
		case "list":
			_, valid = v.([]any)
		case "dict":
			_, valid = v.(map[string]any)
		case "int":
			switch n := v.(type) {
			case json.Number:
				_, e := n.Int64()
				valid = e == nil
			case uint64, int64, int:
				valid = true
			}
		}
		if !valid {
			return nil, fmt.Errorf("invalid type for portable app key %s", k)
		}
		set(result, k, v)
	}
	return result, nil
}
func JSONCompatible(v any) any {
	switch x := v.(type) {
	case int64, uint64, int:
		return json.Number(fmt.Sprint(x))
	case map[string]any:
		p := map[string]any{}
		for k, val := range x {
			p[k] = JSONCompatible(val)
		}
		return p
	case []any:
		p := make([]any, len(x))
		for i, val := range x {
			p[i] = JSONCompatible(val)
		}
		return p
	}
	return v
}
func plistCompatible(v any) any {
	switch x := v.(type) {
	case json.Number:
		if n, e := x.Int64(); e == nil {
			return n
		}
		if n, e := x.Float64(); e == nil {
			return n
		}
	case map[string]any:
		p := map[string]any{}
		for k, val := range x {
			p[k] = plistCompatible(val)
		}
		return p
	case []any:
		p := make([]any, len(x))
		for i, val := range x {
			p[i] = plistCompatible(val)
		}
		return p
	}
	return v
}
func mergeSettings(dst, src map[string]any) {
	for k, v := range src {
		if nested, ok := v.(map[string]any); ok {
			if old, ok := dst[k].(map[string]any); ok {
				mergeSettings(old, nested)
				continue
			}
		}
		dst[k] = v
	}
}
func (a App) appSettings(ctx context.Context, op, dir string, r *report) error {
	if runtime.GOOS != "darwin" {
		a.record(r, "app settings", "skipped", "macOS only", "")
		return nil
	}
	var failures []error
	run := func(name string, fn func() error) {
		if ctx.Err() != nil {
			return
		}
		if err := fn(); err != nil {
			failures = append(failures, err)
			a.record(r, name, "failed", a.localCause(err), "")
		}
	}
	run("Rex", func() error { return a.rexSettings(ctx, op, dir, r) })
	run("Sublime Text", func() error { return a.sublimeSettings(ctx, op, dir, r) })
	run("Helium", func() error { return a.heliumSettings(ctx, op, dir, r) })
	run("Pane", func() error { return a.paneSettings(ctx, op, dir, r) })
	run("YouTube Music", func() error { return a.musicSettings(ctx, op, dir, r) })
	a.record(r, "Tracked GUI configs", "managed", "Ghostty, Karabiner, Leader Key, LinearMouse, OmniWM, Vicinae and Zed deploy through Stow; no duplicate snapshots", "")
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if len(failures) > 0 {
		return errors.New("one or more app settings operations failed")
	}
	return nil
}
func checkLink(path, target string) (bool, error) {
	if _, e := os.Lstat(path); errors.Is(e, fs.ErrNotExist) {
		return true, nil
	} else if e != nil {
		return false, e
	}
	if raw, e := os.Readlink(path); e == nil {
		if !filepath.IsAbs(raw) {
			raw = filepath.Join(filepath.Dir(path), raw)
		}
		if filepath.Clean(raw) == filepath.Clean(target) {
			return false, nil
		}
	}
	return false, errors.New("configured link path already contains a different file")
}
func replaceAppJSON(path string, p map[string]any, prior []byte) error {
	_, current, e := optionalJSON(path)
	if e != nil {
		return e
	}
	if !bytes.Equal(prior, current) {
		return errors.New("app settings changed after preflight; did not replace file")
	}
	if e := os.MkdirAll(filepath.Dir(path), 0700); e != nil {
		return e
	}
	data, e := json.Marshal(p)
	if e != nil {
		return e
	}
	return safefile.ReplaceRegular(path, data)
}
func (a App) heliumSettings(ctx context.Context, op, dir string, r *report) error {
	snapshot := filepath.Join(dir, heliumDomain+".plist")
	root := filepath.Join(a.Home, "Library/Application Support", heliumDomain)
	prefs, local := filepath.Join(root, "Default/Preferences"), filepath.Join(root, "Local State")
	macPath := filepath.Join(a.Home, "Library/Preferences", heliumDomain+".plist")
	readMac := func() (map[string]any, []byte, error) {
		if _, e := os.Lstat(macPath); errors.Is(e, fs.ErrNotExist) {
			return map[string]any{}, nil, nil
		}
		return loadDefaults(ctx, "defaults", heliumDomain)
	}
	if op == "backup" {
		p, raw, e := optionalJSON(prefs)
		if e != nil {
			return e
		}
		if raw == nil {
			a.record(r, "Helium", "skipped", "No Default profile; prior snapshot retained", snapshot)
			return nil
		}
		l, lr, e := optionalJSON(local)
		if e != nil || lr == nil {
			return errors.New("Helium Local State unavailable")
		}
		secure, sr, e := optionalJSON(filepath.Join(root, "Default/Secure Preferences"))
		if e != nil || sr == nil {
			return errors.New("Helium Secure Preferences unavailable")
		}
		mac, _, e := readMac()
		if e != nil {
			return e
		}
		live := []map[string]any{p, l, mac}
		fields := []map[string]string{heliumProfile, heliumLocal, heliumMAC}
		names := []string{"preferences", "localState", "macOS"}
		doc := map[string]any{"version": 1}
		for i, d := range live {
			selected, e := selectSettings(d, fields[i])
			if e != nil {
				return e
			}
			doc[names[i]] = plistCompatible(selected)
		}
		extensions, _ := get(secure, "extensions.settings")
		exts, _ := extensions.(map[string]any)
		var ids []string
		themes := map[string]bool{}
		for id, value := range exts {
			item, ok := value.(map[string]any)
			if !ok || !extensionID.MatchString(id) || item["location"] != json.Number("1") || item["from_webstore"] != true {
				continue
			}
			if _, theme := get(item, "manifest.theme"); theme {
				themes[id] = true
			} else {
				ids = append(ids, id)
			}
		}
		slices.Sort(ids)
		doc["webStoreExtensions"] = ids
		if slices.Contains(ids, catppuccinIDs[0]) && themes[catppuccinIDs[1]] && themes[catppuccinIDs[2]] {
			doc["themeSetup"] = catppuccinRecipe
		}
		if e := savePlist(snapshot, doc); e != nil {
			return e
		}
		a.record(r, "Helium", "saved", "Portable settings and Web Store IDs only", snapshot)
		return nil
	}
	if !regularDir("/Applications/Helium.app") && !regularDir(filepath.Join(a.Home, "Applications/Helium.app")) {
		a.record(r, "Helium", "skipped", "Not installed; rerun after installation", "")
		return nil
	}
	raw, e := safefile.ReadBounded(snapshot, snapshotLimit)
	if errors.Is(e, fs.ErrNotExist) {
		a.record(r, "Helium", "skipped", "No portable snapshot", "")
		return nil
	}
	if e != nil {
		return e
	}
	doc, e := decodePlist(raw)
	if e != nil {
		return e
	}
	if fmt.Sprint(doc["version"]) != "1" {
		return errors.New("unrecognized Helium snapshot version")
	}
	names := []string{"localState", "preferences", "macOS"}
	fields := []map[string]string{heliumLocal, heliumProfile, heliumMAC}
	sections := make([]map[string]any, 3)
	for i, name := range names {
		m, ok := doc[name].(map[string]any)
		if !ok {
			return errors.New("missing Helium snapshot section")
		}
		selected, e := selectSettings(m, fields[i])
		if e != nil || !reflect.DeepEqual(selected, m) {
			return errors.New("Helium snapshot contains an unsupported setting")
		}
		sections[i] = selected
	}
	entries, ok := doc["webStoreExtensions"].([]any)
	if !ok {
		return errors.New("invalid Web Store extension inventory")
	}
	var ids []string
	for _, val := range entries {
		id, ok := val.(string)
		if !ok || !extensionID.MatchString(id) {
			return errors.New("invalid Web Store extension ID")
		}
		ids = append(ids, id)
	}
	if v, ok := doc["themeSetup"]; ok {
		if v != catppuccinRecipe || !slices.Contains(ids, catppuccinIDs[0]) {
			return errors.New("unrecognized Helium theme recipe")
		}
		ids = slices.Concat(catppuccinIDs, slices.DeleteFunc(ids, func(id string) bool { return slices.Contains(catppuccinIDs, id) }))
		a.record(r, "Helium theme", "manual", "Set System appearance. Install Auto Switch (Auto / Mocha), then Mocha (wait until Ready), then Latte", "")
	}
	if e := closed(ctx, "Helium"); e != nil {
		return e
	}
	recoveryRoot := filepath.Join(a.Home, ".local/state/dotfiles/helium-restore")
	if e := os.MkdirAll(recoveryRoot, 0700); e != nil {
		return e
	}
	rollback, e := os.MkdirTemp(recoveryRoot, "rollback.")
	if e != nil {
		return e
	}
	a.record(r, "Helium rollback inputs", "staging", "No writes until exact prior files are staged", rollback)
	files := []string{local, prefs}
	originals := make([][]byte, 2)
	updates := make([]map[string]any, 2)
	changed := make([]bool, 2)
	for i, path := range files {
		old, raw, e := optionalJSON(path)
		if e != nil {
			return e
		}
		originals[i] = raw
		next := maps.Clone(old)
		if raw != nil {
			next, _, _ = decodeAppJSON(raw)
		}
		mergeSettings(next, JSONCompatible(sections[i]).(map[string]any))
		if i == 1 {
			id, _ := get(old, "extensions.theme.id")
			idStr, _ := id.(string)
			if !extensionID.MatchString(idStr) {
				for k, v := range map[string]any{"browser.theme.color_scheme2": 0, "browser.theme.color_variant2": 1, "browser.theme.follows_system_colors": false, "browser.theme.is_grayscale2": false, "browser.theme.user_color2": 0xe5d5fc - 0x1000000, "extensions.theme.id": "user_color_theme_id"} {
					set(next, k, v)
				}
				unset(next, "extensions.theme", "pack")
				unset(next, "autogenerated.theme", "color")
			}
		}
		changed[i] = !reflect.DeepEqual(next, old)
		updates[i] = next
		name := filepath.Base(path) + ".before"
		if raw == nil {
			name += ".absent"
		}
		if e := os.WriteFile(filepath.Join(rollback, name), raw, 0600); e != nil {
			return e
		}
	}
	mac, macRaw, e := readMac()
	if e != nil {
		return e
	}
	name := "macOS.before.plist"
	if macRaw == nil {
		name += ".absent"
	}
	if e := os.WriteFile(filepath.Join(rollback, name), macRaw, 0600); e != nil {
		return e
	}
	if e := closed(ctx, "Helium"); e != nil {
		return e
	}
	var written []int
	apply := func() error {
		for i, path := range files {
			if !changed[i] {
				continue
			}
			if e := replaceAppJSON(path, updates[i], originals[i]); e != nil {
				return e
			}
			written = append(written, i)
		}
		if len(sections[2]) > 0 {
			mergeSettings(mac, sections[2])
			path := filepath.Join(rollback, "macOS.desired.plist")
			if e := savePlist(path, mac); e != nil {
				return e
			}
			_, e := commandOutput(ctx, "defaults", nil, 4096, "import", heliumDomain, path)
			return e
		}
		return nil
	}
	if e := apply(); e != nil {
		restored := closed(context.WithoutCancel(ctx), "Helium") == nil
		if restored {
			for _, i := range slices.Backward(written) {
				raw, e := json.Marshal(updates[i])
				if e != nil {
					restored = false
					continue
				}
				_, now, e := optionalJSON(files[i])
				if e != nil || !bytes.Equal(now, raw) {
					restored = false
					continue
				}
				if originals[i] == nil {
					e = os.Remove(files[i])
				} else {
					e = safefile.ReplaceRegular(files[i], originals[i])
				}
				if e != nil {
					restored = false
				}
			}
		}
		if !restored {
			return errors.New("Helium restore failed and profile rollback was incomplete; exact originals retained")
		}
		return errors.New("Helium restore failed; profile changes rolled back, macOS rollback inputs retained")
	}
	a.record(r, "Helium", "complete", "Portable settings merged; extension installs and imports remain manual", rollback)
	for _, id := range ids {
		a.record(r, "Helium extension", "manual", "Install from the Chrome Web Store", "https://chromewebstore.google.com/detail/"+id)
	}
	a.record(r, "Helium native extension settings", "manual", "Import native exports only; never copy browser profile state", filepath.Join(dir, "helium-exports"))
	return nil
}

func (a App) packageHooks(ctx context.Context, dir string, brewfile []byte, r *report) error {
	if len(brewfile) == 0 {
		var e error
		brewfile, e = safefile.ReadBounded(filepath.Join(dir, "Brewfile"), 2<<20)
		if e != nil {
			return e
		}
	}
	contains := func(kind, name string) bool {
		for _, line := range strings.Split(string(brewfile), "\n") {
			line = strings.TrimSpace(line)
			p := kind + " \"" + name + "\""
			if line == p || strings.HasPrefix(line, p+",") {
				return true
			}
		}
		return false
	}
	if err := a.restoreQuarantine(ctx, dir, r); err != nil {
		return err
	}
	if _, e := exec.LookPath("rustup"); e == nil || contains("brew", "rustup") {
		if _, e := commandOutput(ctx, "rustup", nil, 1<<20, "default"); e != nil {
			if _, e := commandOutput(ctx, "rustup", nil, 8<<20, "default", "stable"); e != nil {
				return fmt.Errorf("Rust toolchain hook: %w", e)
			}
		}
		a.record(r, "rustup", "complete", "Default toolchain available", "")
	}
	if _, e := exec.LookPath("wt"); e == nil || contains("brew", "worktrunk") {
		raw, e := commandOutput(ctx, "wt", nil, 1<<20, "config", "shell", "init", "zsh")
		if e != nil {
			return e
		}
		check := exec.CommandContext(ctx, "/bin/zsh", "-n")
		check.Stdin = bytes.NewReader(raw)
		if e := check.Run(); e != nil {
			return errors.New("Worktrunk shell integration failed syntax check")
		}
		a.record(r, "Worktrunk", "complete", "Zsh integration syntax checked", "")
	}
	if runtime.GOOS == "darwin" && contains("cask", "obsidian") {
		if e := a.enableObsidianCLI(ctx); e != nil {
			return e
		}
		a.record(r, "Obsidian CLI", "complete", "Open Obsidian before using the CLI", "")
	}
	return nil
}
func (a App) enableObsidianCLI(ctx context.Context) error {
	raw, e := commandOutput(ctx, "brew", nil, 4096, "--prefix")
	if e != nil {
		return e
	}
	prefix := strings.TrimSpace(string(raw))
	if !filepath.IsAbs(prefix) {
		return errors.New("invalid Homebrew prefix")
	}
	bundle := "/Applications/Obsidian.app/Contents/MacOS/obsidian-cli"
	if info, e := os.Stat(bundle); e != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0111 == 0 {
		return errors.New("current Obsidian CLI not installed in /Applications")
	}
	link := filepath.Join(prefix, "bin/obsidian")
	create, e := checkLink(link, bundle)
	if e != nil {
		return e
	}
	path := filepath.Join(a.Home, "Library/Application Support/obsidian/obsidian.json")
	data, prior, e := optionalJSON(path)
	if e != nil {
		return e
	}
	need := data["cli"] != true
	if need {
		if e := closed(ctx, "Obsidian"); e != nil {
			return e
		}
	}
	if create {
		if e := os.Symlink(bundle, link); e != nil {
			return e
		}
	}
	if need {
		data["cli"] = true
		if e := replaceAppJSON(path, data, prior); e != nil {
			if create {
				_ = os.Remove(link)
			}
			return e
		}
	}
	return nil
}
