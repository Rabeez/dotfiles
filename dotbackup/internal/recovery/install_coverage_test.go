package recovery

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

var brewInstallLine = regexp.MustCompile(`^(brew|cask) "([^"]+)"(?:,|$)`)
var storeInstallLine = regexp.MustCompile(`^mas "[^"]+", id: ([0-9]+)(?:,|$)`)

func recoveryInstallKeys(file string, input io.Reader) ([]string, error) {
	scan := bufio.NewScanner(input)
	var keys []string
	for scan.Scan() {
		line := strings.TrimSpace(scan.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if file != "Brewfile" {
			keys = append(keys, file+":"+line)
			continue
		}
		if strings.HasPrefix(line, "tap ") {
			continue
		}
		if m := brewInstallLine.FindStringSubmatch(line); m != nil {
			keys = append(keys, m[1]+":"+m[2])
		} else if m := storeInstallLine.FindStringSubmatch(line); m != nil {
			keys = append(keys, "mas:"+m[1])
		} else {
			keys = append(keys, "unrecognized:"+line)
		}
	}
	return keys, scan.Err()
}

func TestInstalledToolManifestsHaveRecoveryDecisions(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	dir := filepath.Join(root, "backups", "external_tools")
	raw, err := os.ReadFile(filepath.Join(dir, "recovery-inventory.json"))
	if err != nil {
		t.Fatal(err)
	}
	var catalog struct {
		Version int
		Tools   map[string]struct {
			Status, Evidence string
		}
	}
	if err := json.Unmarshal(raw, &catalog); err != nil || catalog.Version != 1 || len(catalog.Tools) == 0 {
		t.Fatalf("invalid recovery inventory: %v", err)
	}
	seen := map[string]bool{}
	for _, name := range []string{"Brewfile", "Cargofile", "Gofile", "UVfile", "NPMfile", "PNPMfile", "Yarnfile", "Bunfile"} {
		f, err := os.Open(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		keys, err := recoveryInstallKeys(name, f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		for _, key := range keys {
			if strings.HasPrefix(key, "unrecognized:") {
				t.Errorf("%s: %s; extend the recovery inventory parser before relying on it", name, key)
			}
			seen[key] = true
			decision, ok := catalog.Tools[key]
			if !ok || strings.TrimSpace(decision.Evidence) == "" {
				t.Errorf("%s: %q needs a recovery decision in recovery-inventory.json", name, key)
				continue
			}
			switch decision.Status {
			case "tracked", "adapter", "partial", "defaults", "sync", "unresolved":
			default:
				t.Errorf("%q has unrecognized coverage status %q", key, decision.Status)
			}
		}
	}
	for key := range catalog.Tools {
		if !seen[key] {
			t.Errorf("stale package decision %q; not referenced by a package manifest", key)
		}
	}
}
