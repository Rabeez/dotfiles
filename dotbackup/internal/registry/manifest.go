// Package registry loads and validates the local recovery policy.
package registry

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"dotbackup/internal/safefile"
)

type service struct {
	ID       string `json:"id"`
	Driver   string `json:"driver"`
	Boundary string `json:"boundary"`
}
type Group struct {
	ID        string `json:"id"`
	Inventory string `json:"inventory"`
	Tool      string `json:"tool"`
}
type Target struct {
	ID           string   `json:"id"`
	Label        string   `json:"label"`
	Adapter      string   `json:"adapter"`
	Operations   []string `json:"operations"`
	Source       string   `json:"source"`
	Exclusions   []string `json:"exclusions"`
	Service      string   `json:"service"`
	Requires     []string `json:"requires"`
	Confirmation string   `json:"confirmation"`
	Verification string   `json:"verification"`
	Groups       []Group  `json:"groups"`
}
type Manifest struct {
	Version  int       `json:"version"`
	Services []service `json:"services"`
	Targets  []Target  `json:"targets"`
}

const BookmarkObject = "Bookmarks/live/helium.xbel"
const BookmarkBucket = "main-bucket-for-lifetime"

var servicePolicy = map[string]service{
	"programming_b2": {"programming_b2", "rclone-b2", "Programming"},
	"bookmarks_b2":   {"bookmarks_b2", "b2-native", BookmarkObject},
}
var targetPolicy = map[string]struct{ adapter, source, service, confirm, verify string }{
	"external_tools":   {"packages", "backups/external_tools", "", "none", "backend"},
	"mac_system":       {"preferences", "backups/mac_system", "", "none", "rollback"},
	"programming_data": {"programming", "~/Programming", "programming_b2", "transfer", "download-check"},
	"browser":          {"browser", "backups/browser", "bookmarks_b2", "selected-transfer", "pinned-version-and-local-readback"},
}
var groupTools = map[string]string{
	"Brewfile": "brew", "Cargofile": "cargo", "Gofile": "go", "UVfile": "uv", "NPMfile": "npm", "PNPMfile": "pnpm", "Yarnfile": "yarn", "Bunfile": "bun",
}
var identifier = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)
var toolName = regexp.MustCompile(`^[a-z][a-z0-9_-]*$`)

// Parse a single document and reject duplicate keys, including in nested objects.
func DecodeStrictJSON(data []byte, out any) error {
	d := json.NewDecoder(bytes.NewReader(data))
	var scan func(int) error
	scan = func(depth int) error {
		if depth > 32 {
			return errors.New("JSON nesting limit exceeded")
		}
		tok, err := d.Token()
		if err != nil {
			return err
		}
		switch tok {
		case json.Delim('{'):
			keys := map[string]bool{}
			for d.More() {
				key, err := d.Token()
				if err != nil {
					return err
				}
				name, ok := key.(string)
				if !ok || keys[strings.ToLower(name)] {
					return errors.New("duplicate or invalid JSON key")
				}
				keys[strings.ToLower(name)] = true
				if err := scan(depth + 1); err != nil {
					return err
				}
			}
		case json.Delim('['):
			for d.More() {
				if err := scan(depth + 1); err != nil {
					return err
				}
			}
		default:
			return nil
		}
		_, err = d.Token()
		return err
	}
	if err := scan(0); err != nil {
		return err
	}
	if _, err := d.Token(); err != io.EOF {
		return errors.New("expected a single JSON document")
	}
	d = json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	return d.Decode(out)
}

func Load(repo string) (Manifest, error) {
	var m Manifest
	root, err := os.OpenRoot(repo)
	if err != nil {
		return m, err
	}
	defer root.Close()
	f, err := root.Open("dotbackup/manifest.json")
	if err != nil {
		return m, err
	}
	defer f.Close()
	s, err := f.Stat()
	if err != nil || !s.Mode().IsRegular() || s.Size() > 64<<10 {
		return m, errors.New("invalid manifest file")
	}
	raw, err := io.ReadAll(io.LimitReader(f, 64<<10))
	if err != nil {
		return m, err
	}
	if err := DecodeStrictJSON(raw, &m); err != nil {
		return m, fmt.Errorf("invalid manifest: %w", err)
	}
	if m.Version != 1 || len(m.Services) != len(servicePolicy) || len(m.Targets) != len(targetPolicy) {
		return m, errors.New("unsupported manifest version or incomplete registry")
	}
	seen := map[string]bool{}
	for _, s := range m.Services {
		if p, ok := servicePolicy[s.ID]; !ok || s != p || seen[s.ID] {
			return m, errors.New("invalid or overlapping service boundary")
		}
		seen[s.ID] = true
	}
	seen = map[string]bool{}
	for _, t := range m.Targets {
		p, ok := targetPolicy[t.ID]
		if !ok || seen[t.ID] || t.Adapter != p.adapter || t.Source != p.source || t.Service != p.service || t.Confirmation != p.confirm || t.Verification != p.verify || !slices.Equal(t.Operations, []string{"backup", "restore"}) || !SafeText(t.Label) {
			return m, errors.New("invalid target policy")
		}
		seen[t.ID] = true
		var exclusions []string
		if t.ID == "programming_data" {
			exclusions = []string{"node_modules/**", ".pixi/**"}
		}
		if !slices.Equal(t.Exclusions, exclusions) {
			return m, errors.New("invalid exclusion policy")
		}
		for _, tool := range t.Requires {
			if !toolName.MatchString(tool) {
				return m, errors.New("invalid prerequisite name")
			}
		}
		if t.ID == "browser" {
			if !slices.Equal(t.Groups, []Group{{ID: "bookmarks"}, {ID: "extensions", Inventory: "helium-extensions/manifest.json"}, {ID: "settings", Inventory: "net.imput.helium.plist"}}) {
				return m, errors.New("invalid browser components")
			}
			continue
		}
		ids := map[string]bool{}
		files := map[string]bool{}
		for _, g := range t.Groups {
			if t.ID != "external_tools" || !identifier.MatchString(g.ID) || ids[g.ID] {
				return m, errors.New("invalid package group")
			}
			if g.ID == "thirdparty" {
				if g.Inventory != "thirdparty-builds.json" || g.Tool != "" || files[g.Inventory] {
					return m, errors.New("invalid ThirdParty manifest group")
				}
				ids[g.ID], files[g.Inventory] = true, true
				continue
			}
			if g.Inventory != "" {
				if tool := groupTools[g.Inventory]; tool == "" || tool != g.Tool || files[g.Inventory] {
					return m, errors.New("invalid package inventory")
				}
				files[g.Inventory] = true
			} else if g.Tool != "" || (g.ID != "hooks" && g.ID != "app_settings") {
				return m, errors.New("invalid special group")
			}
			ids[g.ID] = true
		}
	}
	return m, nil
}

func SafeText(s string) bool {
	return strings.TrimSpace(s) != "" && !strings.ContainsAny(s, "\r\n\t\x1b\x00")
}

func (m Manifest) Lookup(id string) (Target, bool) {
	for _, t := range m.Targets {
		if t.ID == id {
			return t, true
		}
	}
	return Target{}, false
}

var b2Bucket = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]*$`)
var prefixPart = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9._ -]*$`)

func ValidateProgrammingDestination(value string) error {
	path, ok := strings.CutPrefix(value, "backblaze-main:")
	parts := strings.Split(path, "/")
	if !ok || len(parts) < 2 || !b2Bucket.MatchString(parts[0]) || parts[1] != "Programming" {
		return errors.New("Programming destination must be backblaze-main:bucket/Programming[/subpath]")
	}
	for _, p := range parts[2:] {
		if !prefixPart.MatchString(p) || strings.TrimSpace(p) != p {
			return errors.New("invalid Programming destination path component")
		}
	}
	return nil
}

func ProgrammingDestination(repo string) (string, error) {
	value, set := os.LookupEnv("DOTFILES_B2_DEST")
	if !set {
		path := filepath.Join(repo, "dotbackup/destination.local")
		raw, err := safefile.ReadPrivate(path, 1024)
		if err != nil {
			return "", errors.New("set DOTFILES_B2_DEST or provide a private dotbackup/destination.local")
		}
		value = strings.TrimSuffix(string(raw), "\n")
	}
	return value, ValidateProgrammingDestination(value)
}
