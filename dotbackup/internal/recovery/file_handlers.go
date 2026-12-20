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
	"runtime"
	"slices"
	"strings"

	"dotbackup/internal/safefile"
)

//go:embed file_handlers.swift
var fileHandlersSwift []byte

var markdownFileTypes = []string{"com.unknown.md", "net.daringfireball.markdown", "net.ia.markdown", "public.markdown"}
var fileHandlerTypes = append(append([]string{}, markdownFileTypes...),
	"scheme:http", "scheme:https", "scheme:mailto", "scheme:magnet", "public.zip-archive", "org.7-zip.7-zip-archive",
	"com.rarlab.rar-archive", "org.gnu.gnu-zip-tar-archive", "public.tar-archive",
	"public.json", "public.yaml", "public.xml", "public.toml")

const fileHandlerSnapshot = "file-handlers.json"

func parseFileHandlers(raw []byte) (map[string]string, error) {
	var handlers map[string]string
	if err := json.Unmarshal(raw, &handlers); err != nil || len(handlers) < len(markdownFileTypes) || len(handlers) > 128 {
		return nil, errors.New("invalid Finder file association snapshot")
	}
	for _, kind := range markdownFileTypes {
		if handlers[kind] == "" {
			return nil, fmt.Errorf("missing Markdown type %s", kind)
		}
	}
	for kind, id := range handlers {
		if !handlerKind(kind) || !bundlePattern.MatchString(id) || len(id) > 255 {
			return nil, errors.New("invalid saved association identifier")
		}
	}

	return handlers, nil
}

func handlerKind(kind string) bool {
	if strings.HasPrefix(kind, "scheme:") {
		return slices.Contains(fileHandlerTypes, kind)
	}
	return len(kind) <= 180 && bundlePattern.MatchString(kind) && !strings.HasPrefix(kind, "dyn.")
}

func (a App) explicitFileTypes() ([]string, error) {
	path, err := plainSettingsPath(a.Home, "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist")
	if err != nil {
		return nil, err
	}
	raw, err := safefile.ReadBounded(path, 1<<20)
	if errors.Is(err, fs.ErrNotExist) {
		return fileHandlerTypes, nil
	}
	if err != nil {
		return nil, err
	}
	doc, err := decodePlist(raw)
	if err != nil {
		return nil, err
	}
	rows, ok := doc["LSHandlers"].([]any)
	if !ok {
		return nil, errors.New("invalid Launch Services handler inventory")
	}
	all := append([]string(nil), fileHandlerTypes...)
	for _, row := range rows {
		r, ok := row.(map[string]any)
		if !ok {
			continue
		}
		k, _ := r["LSHandlerContentType"].(string)
		// Ignore system pseudo-types and callback URL schemes. Web and mail
		// schemes are handled by the explicit policy above.
		if !handlerKind(k) || strings.HasPrefix(k, "com.apple.default-app.") {
			continue
		}
		if r["LSHandlerRoleAll"] == nil && r["LSHandlerRoleViewer"] == nil {
			continue
		}
		if !slices.Contains(all, k) {
			all = append(all, k)
		}
	}
	if len(all) > 128 {
		return nil, errors.New("too many explicit file types")
	}
	slices.Sort(all)
	return all, nil
}

// A missing registration or app during capture is not a request to forget a
// saved default. Keep prior bindings unless a live handler supersedes them.
func mergeFileHandlers(current, previous map[string]string) int {
	retained := 0
	for kind, id := range previous {
		if _, ok := current[kind]; !ok {
			current[kind] = id
			retained++
		}
	}
	return retained
}

func (a App) fileHandlers(ctx context.Context, op, dir string, r *report) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	path := filepath.Join(dir, fileHandlerSnapshot)
	args := []string{op}
	if op == "restore" {
		raw, err := safefile.ReadBounded(path, 16<<10)
		if errors.Is(err, fs.ErrNotExist) {
			a.record(r, "Finder file associations", "skipped", "No saved file associations", path)
			return nil
		}
		if err != nil {
			return err
		}
		handlers, err := parseFileHandlers(raw)
		if err != nil {
			return err
		}
		kinds := make([]string, 0, len(handlers))
		for kind := range handlers {
			kinds = append(kinds, kind)
		}
		slices.Sort(kinds)
		for _, kind := range kinds {
			args = append(args, kind, handlers[kind])
		}
	} else {
		kinds, err := a.explicitFileTypes()
		if err != nil {
			return err
		}
		args = append(args, kinds...)
	}
	work, err := os.MkdirTemp("", "dotbackup-file-handlers-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	script := filepath.Join(work, "handlers.swift")
	if err := os.WriteFile(script, fileHandlersSwift, 0600); err != nil {
		return err
	}
	var savedCount, unresolved, retained int
	run := func() error {
		raw, err := commandOutput(ctx, "/usr/bin/swift", nil, 16<<10, append([]string{script}, args...)...)
		if err != nil {
			return fmt.Errorf("Finder file associations require the macOS GUI user and Swift toolchain: %w", err)
		}
		if op == "restore" {
			return nil
		}
		var handlers, previous map[string]string
		if err := json.Unmarshal(raw, &handlers); err != nil || handlers == nil {
			return errors.New("invalid current file associations; previous snapshot retained")
		}
		if old, err := safefile.ReadBounded(path, 16<<10); err == nil {
			previous, err = parseFileHandlers(old)
			if err != nil {
				return err
			}
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		unresolved = len(args) - 1 - len(handlers)
		retained = mergeFileHandlers(handlers, previous)
		savedCount = len(handlers)
		data, err := json.MarshalIndent(handlers, "", "  ")
		if err != nil {
			return err
		}
		if _, err := parseFileHandlers(data); err != nil {
			return err
		}
		return safefile.ReplaceRegular(path, append(data, '\n'))
	}
	label := "Capturing file and URL associations"
	if op == "restore" {
		label = "Restoring and verifying file and URL associations"
	}
	if err := a.progress(ctx, label, run); err != nil {
		return err
	}
	if op == "restore" {
		a.record(r, "Finder file associations", "applied", "Verified saved file and URL associations; unrelated settings untouched", path)
	} else {
		a.record(r, "Finder file associations", "saved", fmt.Sprintf("%d handlers saved (%d retained from the previous capture); %d requested types have no live target", savedCount, retained, unresolved), path)
	}
	return nil
}
