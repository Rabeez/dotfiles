package recovery

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"dotbackup/internal/bookmarks"
	"dotbackup/internal/registry"
)

var heliumProfileName = regexp.MustCompile(`^(Default|Profile [0-9]+)$`)

func validateBrowserOptions(t registry.Target, op string, o Options) error {
	seen := map[string]bool{}
	for _, part := range o.Only {
		if seen[part] || !slices.ContainsFunc(t.Groups, func(g registry.Group) bool { return g.ID == part }) {
			return errors.New("unknown or duplicate browser component; choose bookmarks, extensions, settings")
		}
		seen[part] = true
	}
	if o.Online && !o.browserPart("bookmarks") {
		return errors.New("--online requires the bookmarks component")
	}
	if o.HeliumProfile != "" && !heliumProfileName.MatchString(o.HeliumProfile) {
		return errors.New("invalid Helium profile directory")
	}
	if o.OpenExtensionStores && (op != "restore" || !o.browserPart("extensions") || o.Online) {
		return errors.New("--open-extension-stores requires restore with extensions selected")
	}
	if o.StageBookmarks && (op != "restore" || !o.browserPart("bookmarks")) {
		return errors.New("--stage-bookmarks requires restore with bookmarks selected")
	}
	if (o.Browser != "" || o.ForceBrowser || o.AllowEmpty) && (op != "backup" || !o.browserPart("bookmarks")) {
		return errors.New("bookmark source flags require backup with bookmarks selected")
	}
	if o.Browser != "" && !bookmarks.Selector.MatchString(o.Browser) {
		return errors.New("invalid bookmark browser/profile selector")
	}
	return nil
}

func (o Options) browserPart(part string) bool {
	return len(o.Only) == 0 || slices.Contains(o.Only, part)
}

func (a App) heliumPaths(profile string) (root, dir string, err error) {
	if profile == "" {
		profile = "Default"
	}
	if !heliumProfileName.MatchString(profile) {
		return "", "", errors.New("invalid Helium profile directory")
	}
	if !a.desktopInstalled("Helium") {
		return "", "", errors.New("install Helium with Homebrew (helium-browser), then open the target profile once")
	}
	dir, err = plainSettingsPath(a.Home, filepath.Join(heliumRoot, profile))
	if err != nil {
		return "", "", err
	}
	if !regularDir(dir) {
		return "", "", errors.New("Helium profile does not exist; open and initialize it in Helium first")
	}
	return filepath.Dir(dir), dir, nil
}

func (a App) browser(ctx context.Context, op string, t registry.Target, o Options, r *report) error {
	bookmarksSelected := o.browserPart("bookmarks")
	settings, extensions := o.browserPart("settings"), o.browserPart("extensions")
	replaces := op == "restore" && bookmarksSelected && !o.StageBookmarks
	if o.Apply && bookmarksSelected && !a.interactive() {
		return errors.New("bookmark transfer requires interactive confirmation on a TTY")
	}
	if replaces && o.Apply && o.HeliumProfile == "" {
		return errors.New("name the destination with --helium-profile or use --stage-bookmarks")
	}
	dir, err := plainSettingsPath(a.Repo, t.Source)
	if err != nil {
		return err
	}
	profile := o.HeliumProfile
	if profile == "" {
		profile = "Default"
	}
	if !o.Apply {
		r.Status = "planned"
		args := op + " browser" + browserFlags(o)
		if replaces && o.HeliumProfile == "" {
			args += " --helium-profile Default"
		}
		r.applyCommand = a.previewCommand(args)
		a.section(t.Label)
	}
	var heliumDir string
	var entries []heliumExtension
	if !o.Online && (settings || extensions || replaces) {
		if err := a.progress(ctx, "Checking Helium profile and selected backup inputs", func() error {
			if op == "restore" {
				if settings {
					if _, e := readHeliumSnapshot(filepath.Join(dir, heliumDomain+".plist")); e != nil {
						return fmt.Errorf("validate Helium settings: %w", e)
					}
				}
				if extensions {
					entries, err = readHeliumExtensions(ctx, dir)
					if err != nil {
						return err
					}
				}
			}
			_, heliumDir, err = a.heliumPaths(profile)
			if err != nil {
				return err
			}
			if o.Apply && (replaces || op == "restore" && settings || o.OpenExtensionStores) {
				return closed(ctx, "Helium")
			}
			return nil
		}); err != nil {
			return err
		}
	}
	if !o.Apply && !o.Online {
		if settings {
			a.record(r, "Helium settings", "proposed", "Allowlisted preferences and app-level settings for Helium / "+profile, filepath.Join(dir, heliumDomain+".plist"))
		}
		if extensions {
			a.record(r, "Helium extensions", "proposed", "Review the extension inventory and linked exports for Helium / "+profile, filepath.Join(dir, "helium-extensions/manifest.json"))
		}
		if !bookmarksSelected {
			return nil
		}
		a.record(r, "Backblaze", "manual", "Add --online to check the remote without changing it", registry.BookmarkObject)
		if op == "backup" {
			return a.previewBookmarks(ctx, o, r)
		}
		if replaces {
			a.record(r, "Bookmark replacement", "proposed", "Confirm replacement of the local Bar, Other and Mobile roots; private rollback first", heliumDir)
		} else {
			a.record(r, "Bookmark staging", "proposed", "Save verified XBEL and HTML without modifying Helium", "")
		}
		return nil
	}
	if bookmarksSelected {
		var runErr error
		if op == "backup" {
			runErr = a.publishBookmarks(ctx, o, r)
		} else if replaces && o.Apply {
			runErr = a.restoreBrowserBookmarks(ctx, heliumDir, r)
		} else {
			runErr = a.bookmarks(ctx, o.Apply, r)
		}
		if runErr != nil {
			return runErr
		}
	}
	if o.Online {
		return nil
	}
	if settings {
		if err := a.bufferedProgress(r, func(quiet App) error {
			return quiet.progress(ctx, "Processing portable Helium settings", func() error { return quiet.heliumSettings(ctx, op, dir, profile, r) })
		}); err != nil {
			return fmt.Errorf("Helium settings: %w", err)
		}
	}
	if extensions {
		if err := a.bufferedProgress(r, func(quiet App) error {
			return quiet.progress(ctx, "Checking the Helium extension inventory and exports", func() error {
				return quiet.browserExtensions(ctx, op, dir, heliumDir, entries, o.OpenExtensionStores, r)
			})
		}); err != nil {
			return fmt.Errorf("Helium extensions: %w", err)
		}
	}
	return nil
}

func browserFlags(o Options) string {
	var args string
	if len(o.Only) > 0 {
		args += " --only " + shellQuote(strings.Join(o.Only, ","))
	}
	if o.HeliumProfile != "" {
		args += " --helium-profile " + shellQuote(o.HeliumProfile)
	}
	if o.StageBookmarks {
		args += " --stage-bookmarks"
	}
	if o.OpenExtensionStores {
		args += " --open-extension-stores"
	}
	return args
}
