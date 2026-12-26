package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"dotbackup/internal/safefile"
)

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
	var xcodeAssetsErr error
	run("Xcode native settings", func() error {
		xcodeAssetsErr = a.xcodeAssets(ctx, op, r)
		return xcodeAssetsErr
	})
	run("calibre native assets", func() error { return a.calibreAssets(ctx, op, r) })
	run("calibre", func() error { return a.calibreSettings(ctx, op, dir, r) })
	run("IINA subtitle plugin", func() error { return a.iinaSubtitleSettings(ctx, op, dir, r) })
	run("RetroArch", func() error { return a.retroarchSettings(ctx, op, r) })
	run("VLC interface", func() error { return a.vlcSettings(ctx, op, dir, r) })
	run("Sublime Text", func() error { return a.sublimeSettings(ctx, op, dir, r) })
	run(markdownPreview, func() error { return a.markdownPreviewSettings(ctx, op, dir, r) })
	run("Finder file associations", func() error { return a.fileHandlers(ctx, op, dir, r) })
	run("Pane", func() error { return a.paneSettings(ctx, op, dir, r) })
	run("YouTube Music", func() error { return a.musicSettings(ctx, op, dir, r) })
	for _, policy := range appDefaultsPolicies {
		run(policy.name, func() error {
			if op == "restore" && policy.name == "Xcode" && xcodeAssetsErr != nil {
				return errors.New("Xcode selection not changed because native asset restore failed")
			}
			return a.portableAppDefaults(ctx, op, dir, policy, r)
		})
	}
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
	return a.restoreQuarantine(ctx, dir, r)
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
