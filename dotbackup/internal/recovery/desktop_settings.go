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
	"reflect"
	"regexp"
	"slices"
	"strings"

	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

const rexDomain = "com.superlogical.rex"

var rexKeys = func() map[string]bool {
	keys := map[string]bool{}
	for _, key := range strings.Fields(`
SUAutomaticallyUpdate SUEnableAutomaticChecks SUScheduledCheckInterval
rex.agents.names-sessions rex.developer-mode-enabled
rex.server.automatic-restart-enabled rex.server.block-plugin-reload-enabled
`) {
		keys[key] = true
	}
	for _, key := range strings.Fields(`
activePaneBorderColor activePaneBorderOpacity activePaneBorderTransition
activityGrouping activityGroupingResetToPriority appearance appIcon appIconVisibility
cursorShader cursorShadersEnabled customThemes darkThemeID lightThemeID
experiments.isAdvancedAppearanceEnabled experiments.terminalGridAnchor
floatingTaskbarCorner inactivePaneFadeMode interfaceStyle launchKeyboardLayoutID
notificationPosition paneDensity paneHeaderVisibility playsProgramActivitySounds
prefersGeneratedTitles programActivityStatusPreferences shellIconTheme
showsActivePaneBorder showsPaneHeaders showsProgramActivityDockBadge
showsProgramActivityNotifications showsProgramStatusInTabs sidebarCollapsed
sidebarPosition sidebarShowsActivity sidebarSwipe tabBarEdge tabIconColorMode
tabIconCount tabIconTintMode tabStyle terminalCellHeightPercent terminalFontName
terminalFontPointSize terminalFontSmoothing terminalFontStyle terminalImproveTextContrast
terminalOptionKeyBehavior terminalPaddingX terminalPaddingY terminalSmoothScrolling
terminalUsesDisplayP3 terminalUseThemePalette toolbarBehavior usesAdvancedCustomization
usesInactiveWindowStyles usesPaneGlass usesStandardInactiveWindowPaneStyles
windowBlurPercent windowTransparencyPercent
`) {
		keys["Workspace."+key] = true
	}
	return keys
}()

func portableRex(current map[string]any) (map[string]any, error) {
	selected := map[string]any{}
	for key, value := range current {
		if !rexKeys[key] {
			continue
		}
		if key == "Workspace.customThemes" || key == "Workspace.programActivityStatusPreferences" {
			raw, ok := value.([]byte)
			if !ok || !json.Valid(raw) {
				return nil, fmt.Errorf("invalid Rex JSON data for %s", key)
			}
		}
		selected[key] = value
	}
	return selected, nil
}

func (a App) rexSettings(ctx context.Context, op, dir string, r *report) error {
	snapshot := filepath.Join(dir, rexDomain+".plist")
	if op == "backup" {
		if _, err := os.Lstat(filepath.Join(a.Home, "Library/Preferences", rexDomain+".plist")); errors.Is(err, fs.ErrNotExist) {
			a.record(r, "Rex", "skipped", "No live preferences; previous snapshot retained", snapshot)
			return nil
		} else if err != nil {
			return err
		}
		current, _, err := loadDefaults(ctx, "/usr/bin/defaults", rexDomain)
		if err != nil {
			return err
		}
		selected, err := portableRex(current)
		if err != nil {
			return err
		}
		if len(selected) == 0 {
			return errors.New("no portable Rex preferences found; previous snapshot retained")
		}
		if err := savePlist(snapshot, selected); err != nil {
			return err
		}
		a.record(r, "Rex", "saved", fmt.Sprintf("%d allowlisted preference keys", len(selected)), snapshot)
		return nil
	}
	raw, err := readRegularSettings(snapshot)
	if errors.Is(err, fs.ErrNotExist) {
		a.record(r, "Rex", "skipped", "No portable snapshot", snapshot)
		return nil
	}
	if err != nil {
		return err
	}
	if !a.desktopInstalled("Rex") {
		return errors.New("saved settings require Rex; install it and retry app settings")
	}
	doc, err := decodePlist(raw)
	if err != nil {
		return err
	}
	selected, err := portableRex(doc)
	if err != nil {
		return err
	}
	if len(selected) == 0 || len(selected) != len(doc) {
		return errors.New("Rex snapshot must contain only allowlisted settings")
	}
	if err := closed(ctx, "Rex"); err != nil {
		return err
	}
	current, _, err := loadDefaults(ctx, "/usr/bin/defaults", rexDomain)
	if err != nil {
		return err
	}
	changed := false
	for key, value := range selected {
		if !reflect.DeepEqual(current[key], value) {
			current[key] = value
			changed = true
		}
	}
	if !changed {
		a.record(r, "Rex", "unchanged", "Preferences already match the snapshot", snapshot)
		return nil
	}
	work, err := os.MkdirTemp("", "dotbackup-rex-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	merged := filepath.Join(work, "merged.plist")
	if err := savePlist(merged, current); err != nil {
		return err
	}
	if err := closed(ctx, "Rex"); err != nil {
		return err
	}
	if _, err := commandOutput(ctx, "/usr/bin/defaults", nil, 4096, "import", rexDomain, merged); err != nil {
		return err
	}
	a.record(r, "Rex", "applied", "Portable keys merged; session and machine-local state retained", snapshot)
	return nil
}

var sublimeTrackedFiles = []string{"Preferences.sublime-settings", ".neovintageousrc", "minimal_chrome.py"}

const sublimePackageList = "Package Control.sublime-settings"

var jsoncComments = regexp.MustCompile(`"(?:[^"\\]|\\.)*"|//[^\r\n]*|/\*[\s\S]*?\*/`)
var jsoncTokens = regexp.MustCompile(`"(?:[^"\\]|\\.)*"|,[\t\r\n ]*[}\]]`)

func parseJSONC(raw []byte) (map[string]json.RawMessage, error) {
	text := jsoncComments.ReplaceAllFunc(bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf")), func(m []byte) []byte {
		if m[0] == '/' {
			return []byte(" ")
		}
		return m
	})
	text = jsoncTokens.ReplaceAllFunc(text, func(m []byte) []byte {
		if m[0] == ',' {
			return m[1:]
		}
		return m
	})
	var settings map[string]json.RawMessage
	if json.Unmarshal(text, &settings) != nil || settings == nil {
		return nil, errors.New("Preferences.sublime-settings must contain a valid JSONC object")
	}
	return settings, nil
}
func portableSublime(raw []byte) ([]byte, error) {
	settings, err := parseJSONC(raw)
	if err != nil {
		return nil, err
	}
	if _, exists := settings["neovintageous_build_version"]; !exists {
		return raw, nil
	}
	delete(settings, "neovintageous_build_version")
	out, err := json.MarshalIndent(settings, "", "    ")
	return append(out, '\n'), err
}
func mergeSublimePreferences(tracked, current []byte) ([]byte, error) {
	owned, err := parseJSONC(tracked)
	if err != nil {
		return nil, err
	}
	if current == nil {
		return tracked, nil
	}
	live, err := parseJSONC(current)
	if err != nil {
		return nil, err
	}
	changed := false
	for key, value := range owned {
		var have, want bytes.Buffer
		if json.Compact(&have, live[key]) == nil && json.Compact(&want, value) == nil && bytes.Equal(have.Bytes(), want.Bytes()) {
			continue
		}
		changed = true
		live[key] = value
	}
	if !changed {
		return current, nil
	}
	out, err := json.MarshalIndent(live, "", "    ")
	return append(out, '\n'), err
}

func sublimePackages(raw, prior []byte, restore bool) ([]byte, error) {
	settings, err := parseJSONC(raw)
	if err != nil {
		return nil, err
	}
	var packages []string
	if json.Unmarshal(settings["installed_packages"], &packages) != nil || packages == nil {
		return nil, errors.New("Package Control settings have no valid installed_packages list")
	}
	for _, p := range packages {
		if !registry.SafeText(p) || len(p) > 256 {
			return nil, errors.New("invalid Sublime package name")
		}
	}
	out := map[string]json.RawMessage{}
	if restore && prior != nil {
		out, err = parseJSONC(prior)
		if err != nil {
			return nil, err
		}
		if existing, ok := out["installed_packages"]; ok {
			var names []string
			if json.Unmarshal(existing, &names) != nil {
				return nil, errors.New("existing Sublime package inventory is invalid")
			}
			packages = append(packages, names...)
		}
	}
	slices.Sort(packages)
	packages = slices.Compact(packages)
	out["installed_packages"], err = json.Marshal(packages)
	if err != nil {
		return nil, err
	}
	if restore {
		out["install_missing"] = json.RawMessage("true")
	}
	data, err := json.MarshalIndent(out, "", "    ")
	return append(data, '\n'), err
}

func readRegularSettings(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("refusing non-regular file: %s", path)
	}
	return safefile.ReadBounded(path, snapshotLimit)
}
func (a App) desktopInstalled(name string) bool {
	return regularDir(filepath.Join("/Applications", name+".app")) || regularDir(filepath.Join(a.Home, "Applications", name+".app"))
}
func (a App) sublimeSettings(ctx context.Context, op, dir string, r *report) error {
	live, err := plainSettingsPath(a.Home, "Library/Application Support/Sublime Text/Packages/User")
	if err != nil {
		return err
	}
	saved := filepath.Join(dir, "sublime-text")
	if op == "restore" && (regularDir(saved) || regularDir(filepath.Join(a.Repo, ".config/sublime-text"))) && !a.desktopInstalled("Sublime Text") {
		return errors.New("saved settings require Sublime Text; install it and retry app settings")
	}
	src, dst := live, saved
	if op == "restore" {
		src, dst = saved, live
	}
	if info, err := os.Lstat(dst); err == nil && !info.IsDir() {
		return errors.New("refusing redirected settings directory")
	} else if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	type update struct {
		path string
		data []byte
	}
	var updates []update
	present := 0
	files := []string{sublimePackageList}
	tracked := filepath.Join(a.Repo, ".config/sublime-text")
	if op == "restore" && regularDir(tracked) {
		files = append(files, sublimeTrackedFiles...)
	}
	for _, name := range files {
		from := src
		if name != sublimePackageList {
			from = tracked
		}
		data, err := readRegularSettings(filepath.Join(from, name))
		if errors.Is(err, fs.ErrNotExist) && name == sublimePackageList {
			continue
		}
		if err != nil {
			return err
		}
		present++
		if name == "Preferences.sublime-settings" {
			if _, err := portableSublime(data); err != nil {
				return err
			}
		}
		path := filepath.Join(dst, name)
		prior, err := readRegularSettings(path)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if name == "Preferences.sublime-settings" {
			data, err = mergeSublimePreferences(data, prior)
			if err != nil {
				return err
			}
		} else if name == sublimePackageList {
			data, err = sublimePackages(data, prior, op == "restore")
			if err != nil {
				return err
			}
		}
		if !bytes.Equal(data, prior) {
			updates = append(updates, update{path, data})
		}
	}
	if present == 0 {
		a.record(r, "Sublime Text", "skipped", "No portable source files; destination unchanged", src)
		return nil
	}
	if len(updates) == 0 {
		a.record(r, "Sublime Text", "unchanged", "Portable settings already match", dst)
		if op == "restore" {
			return a.sublimePackageControl(ctx, r)
		}
		return nil
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if op == "restore" {
		if err := closed(ctx, "sublime_text"); err != nil {
			return err
		}
	}
	if err := os.MkdirAll(dst, 0700); err != nil {
		return err
	}
	status := "saved"
	if op == "restore" {
		status = "applied"
	}
	for _, u := range updates {
		if err := safefile.ReplaceRegular(u.path, u.data); err != nil {
			return err
		}
		verified, err := readRegularSettings(u.path)
		if err != nil || !bytes.Equal(verified, u.data) {
			return errors.New("could not verify Sublime setting file; retry app settings")
		}
		a.record(r, "Sublime Text", status, "Portable user settings only; read back", u.path)
	}
	if op == "restore" {
		return a.sublimePackageControl(ctx, r)
	}
	return nil
}
