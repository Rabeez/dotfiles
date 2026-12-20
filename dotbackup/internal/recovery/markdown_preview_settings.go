package recovery

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"time"

	"howett.net/plist"

	"dotbackup/internal/safefile"
)

const markdownPreview = "Markdown Preview"
const markdownSnapshot = "markdown-preview.plist"

type markdownDomain struct {
	section, domain string
	keys            map[string]string
}

var markdownDomains = []markdownDomain{
	{"app", "Library/Containers/sh.pluk.md-preview/Data/Library/Preferences/sh.pluk.md-preview", map[string]string{
		"MarkdownPreview.autoSaveIntervalMinutes": "int", "MarkdownPreview.opensDocumentsInTabs": "bool",
		"MarkdownPreview.opensMarkdownLinksInNewWindows": "bool", "MarkdownPreview.outlineFollowsPointer": "bool",
		"MarkdownPreview.sendAnonymousCrashReports": "bool", "MarkdownPreview.shareAnonymousUsageAnalytics": "bool",
		"Sidebar.Mode": "int",
	}},
	{"shared", "Library/Group Containers/5P3TSMNV42.doc.md-preview/Library/Preferences/5P3TSMNV42.doc.md-preview", map[string]string{
		"MarkdownPreview.appearance": "str", "MarkdownPreview.renderer": "str", "MarkdownPreview.theme.appliedPreset": "str",
	}},
}

const savedLook = "MarkdownPreview.theme.savedLook.v1."

var markdownLooks = []string{"Bold", "Calm", "Dusk", "Focus", "Graphite", "Midnight", "Original", "Paper", "Quiet"}

func markdownPortable(data map[string]any, section string, keys map[string]string) (map[string]any, error) {
	out := map[string]any{}
	for key, value := range data {
		var valid bool
		switch keys[key] {
		case "bool":
			_, valid = value.(bool)
		case "int":
			switch value.(type) {
			case int64, uint64:
				valid = true
			}
		case "str":
			s, ok := value.(string)
			valid = ok && len(s) <= 128
		default:
			if section != "shared" || !strings.HasPrefix(key, savedLook) || !slices.Contains(markdownLooks, strings.TrimPrefix(key, savedLook)) {
				continue
			}
			raw, ok := value.([]byte)
			if ok && len(raw) <= 16<<10 {
				// The app saves theme presets as JSON data. Normalize key order
				// so rewriting the same theme doesn't churn the backup.
				if theme, _, err := decodeAppJSON(raw); err == nil {
					if canonical, err := json.Marshal(theme); err == nil {
						value, valid = canonical, true
					}
				}
			}
		}
		if !valid {
			return nil, fmt.Errorf("invalid Markdown Preview preference %s", key)
		}
		out[key] = value
	}
	return out, nil
}

//go:embed initialize_markdown.swift
var initializeMarkdownSwift []byte

func (a App) initializeMarkdownPreview(ctx context.Context) error {
	args := []string{}
	for _, d := range markdownDomains {
		parent := filepath.Dir(filepath.Join(a.Home, d.domain))
		if resolved, err := filepath.EvalSymlinks(parent); err != nil || resolved != parent {
			args = append(args, parent)
		}
	}
	if len(args) == 0 {
		return nil
	}
	if err := closed(ctx, markdownPreview); err != nil {
		return err
	}
	work, err := os.MkdirTemp("", "dotbackup-markdown-initialize-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	path := filepath.Join(work, "initialize.swift")
	if err := os.WriteFile(path, initializeMarkdownSwift, 0600); err != nil {
		return err
	}
	bounded, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if _, err := commandOutput(bounded, "/usr/bin/swift", nil, 4096, append([]string{path}, args...)...); err != nil {
		return fmt.Errorf("first-launch initialization did not complete in this desktop session; retry app settings: %w", err)
	}
	return nil
}

func (a App) markdownPreviewSettings(ctx context.Context, op, dir string, r *report) error {
	path := filepath.Join(dir, markdownSnapshot)
	if op == "backup" {
		return a.syncMarkdownPreview(ctx, op, path, r, markdownDomains)
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Restoring Markdown Preview settings", func() error {
			return quiet.syncMarkdownPreview(ctx, op, path, r, markdownDomains)
		})
	})
}

func (a App) syncMarkdownPreview(ctx context.Context, op, snapshot string, r *report, domains []markdownDomain) error {
	sections := map[string]any{}
	liveDomains := slices.EqualFunc(domains, markdownDomains, func(x, y markdownDomain) bool { return x.domain == y.domain })
	guardClosed := func() error {
		if liveDomains {
			return closed(ctx, markdownPreview)
		}
		return ctx.Err()
	}
	if op == "restore" {
		raw, err := readRegularSettings(snapshot)
		if errors.Is(err, fs.ErrNotExist) {
			a.record(r, markdownPreview, "skipped", "No portable snapshot", snapshot)
			return nil
		}
		if err != nil {
			return err
		}
		sections, err = decodePlist(raw)
		if err != nil || len(sections) != len(domains) {
			return errors.New("invalid Markdown Preview snapshot sections")
		}
		for _, d := range domains {
			data, ok := sections[d.section].(map[string]any)
			if !ok || len(data) == 0 {
				return errors.New("missing Markdown Preview snapshot section")
			}
			selected, err := markdownPortable(data, d.section, d.keys)
			if err != nil {
				return err
			}
			if len(selected) != len(data) {
				return errors.New("unsupported preference in Markdown Preview snapshot")
			}
			sections[d.section] = selected
		}
		if liveDomains {
			if !a.desktopInstalled(markdownPreview) {
				return errors.New("saved settings require Markdown Preview; install it and retry app settings")
			}
			if err := a.initializeMarkdownPreview(ctx); err != nil {
				return err
			}
		}
	}
	if err := guardClosed(); err != nil {
		return err
	}
	home, err := filepath.EvalSymlinks(a.Home)
	if err != nil {
		return err
	}
	type update struct {
		domain          string
		current, merged map[string]any
	}
	var updates []update
	for _, d := range domains {
		domain := filepath.Join(home, d.domain)
		live := domain + ".plist"
		parent := filepath.Dir(live)
		resolved, err := filepath.EvalSymlinks(parent)
		if err != nil || resolved != parent {
			if op == "backup" && errors.Is(err, fs.ErrNotExist) {
				a.record(r, markdownPreview, "skipped", "No preference store; previous snapshot retained", snapshot)
				return nil
			}
			return errors.New("Markdown Preview preference directory unavailable or redirected")
		}
		info, err := os.Lstat(live)
		if errors.Is(err, fs.ErrNotExist) && op == "backup" {
			a.record(r, markdownPreview, "skipped", "No preference file; previous snapshot retained", snapshot)
			return nil
		}
		if (err != nil && !errors.Is(err, fs.ErrNotExist)) || (info != nil && !info.Mode().IsRegular()) {
			return errors.New("Markdown Preview preference file is not a regular file")
		}
		current, _, err := loadDefaults(ctx, "/usr/bin/defaults", domain)
		if err != nil {
			return fmt.Errorf("read Markdown Preview %s preferences: %w", d.section, err)
		}
		if op == "backup" {
			selected, err := markdownPortable(current, d.section, d.keys)
			if err != nil {
				return err
			}
			if len(selected) == 0 {
				return fmt.Errorf("no portable Markdown Preview %s preferences; previous snapshot retained", d.section)
			}
			sections[d.section] = selected
			continue
		}
		merged := make(map[string]any, len(current))
		for k, v := range current {
			merged[k] = v
		}
		for k, v := range sections[d.section].(map[string]any) {
			merged[k] = v
		}
		if !reflect.DeepEqual(merged, current) {
			updates = append(updates, update{domain, current, merged})
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if op == "backup" {
		raw, err := plist.MarshalIndent(sections, plist.XMLFormat, "\t")
		if err != nil {
			return err
		}
		if err := safefile.ReplaceRegular(snapshot, raw); err != nil {
			return err
		}
		a.record(r, markdownPreview, "saved", "Portable app and shared theme preferences only; history and identifiers excluded", snapshot)
		return nil
	}
	if len(updates) == 0 {
		a.record(r, markdownPreview, "skipped", "Portable preferences already match", snapshot)
		return nil
	}
	stage, err := os.MkdirTemp("", "dotbackup-markdown-preview-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	staged := make([]string, len(updates))
	for i, u := range updates {
		staged[i] = filepath.Join(stage, fmt.Sprintf("%d.plist", i))
		if err := savePlist(staged[i], u.merged); err != nil {
			return err
		}
	}
	for i, u := range updates {
		if err := guardClosed(); err != nil {
			return err
		}
		latest, _, err := loadDefaults(ctx, "/usr/bin/defaults", u.domain)
		if err != nil || !reflect.DeepEqual(latest, u.current) {
			return errors.New("Markdown Preview preferences changed during restore; quit the app and retry")
		}
		if _, err := commandOutput(ctx, "/usr/bin/defaults", nil, 4096, "import", u.domain, staged[i]); err != nil {
			return fmt.Errorf("merge Markdown Preview preferences (restore may be partial; retry after quitting the app): %w", err)
		}
		applied, _, err := loadDefaults(ctx, "/usr/bin/defaults", u.domain)
		if err != nil || !reflect.DeepEqual(applied, u.merged) {
			return errors.New("could not verify merged Markdown Preview preferences; quit the app and retry")
		}
	}
	a.record(r, markdownPreview, "applied", "Portable preferences merged and verified", snapshot)
	return nil
}
