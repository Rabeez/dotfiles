package recovery

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"dotbackup/internal/registry"
)

func TestTrackedInputs(t *testing.T) {
	repo := filepath.Join("..", "..", "..")
	m, e := registry.Load(repo)
	if e != nil {
		t.Fatal(e)
	}
	external, _ := m.Lookup("external_tools")
	dir := filepath.Join(repo, external.Source)
	for _, g := range external.Groups {
		if g.ID == "thirdparty" {
			if _, err := loadLocalBuilds(filepath.Join(dir, g.Inventory)); err != nil {
				t.Fatal(err)
			}
			continue
		}
		if g.Inventory == "" || g.Tool == "brew" {
			continue
		}
		raw, e := os.ReadFile(filepath.Join(dir, g.Inventory))
		if e != nil {
			t.Fatal(e)
		}
		if _, e := manifestPackages(raw); e != nil {
			t.Fatalf("%s: %v", g.Inventory, e)
		}
	}
	raw, e := os.ReadFile(filepath.Join(repo, "backups/browser/net.imput.helium.plist"))
	if e != nil {
		t.Fatal(e)
	}
	p, e := decodePlist(raw)
	if e != nil {
		t.Fatal(e)
	}
	for name, policy := range map[string]map[string]string{"preferences": heliumProfile, "localState": heliumLocal, "macOS": heliumMAC} {
		v, ok := p[name].(map[string]any)
		if !ok {
			t.Fatal(name)
		}
		if _, e := selectSettings(v, policy); e != nil {
			t.Fatalf("%s: %v", name, e)
		}
	}
}

func TestFailedPackageInventoryDoesNotEraseCapture(t *testing.T) {
	repo := t.TempDir()
	dir := filepath.Join(repo, "backups/external_tools")
	if e := os.MkdirAll(dir, 0700); e != nil {
		t.Fatal(e)
	}
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	original := []byte("cargo-tool\n")
	inventory := filepath.Join(dir, "Cargofile")
	if e := os.WriteFile(inventory, original, 0600); e != nil {
		t.Fatal(e)
	}
	tool := filepath.Join(bin, "cargo")
	if e := os.WriteFile(tool, []byte("#!/bin/sh\necho 'opaque-secret' >&2\nexit 1\n"), 0700); e != nil {
		t.Fatal(e)
	}
	a := App{Repo: repo, JSON: true, Out: io.Discard, ErrOut: io.Discard}
	r := &report{}
	e := a.packages(context.Background(), "backup", registry.Target{Source: "backups/external_tools", Groups: []registry.Group{{ID: "cargo", Tool: "cargo", Inventory: "Cargofile"}}}, Options{Group: "cargo"}, r)
	if e == nil {
		t.Fatal("failed capture was reported as complete")
	}
	raw, e := os.ReadFile(inventory)
	if e != nil || string(raw) != string(original) {
		t.Fatal("previous inventory lost", e)
	}
	serialized, e := json.Marshal(r)
	if e != nil || strings.Contains(string(serialized), "opaque-secret") {
		t.Fatal("raw subprocess diagnostics leaked")
	}
}

func TestInvalidPreferenceInputDoesNotApply(t *testing.T) {
	base := t.TempDir()
	home := filepath.Join(base, "home")
	snap := filepath.Join(base, "snap")
	if e := os.Mkdir(home, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.Mkdir(snap, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(snap, "NSGlobalDomain.plist"), []byte("broken snapshot"), 0600); e != nil {
		t.Fatal(e)
	}
	marker := filepath.Join(base, "mutated")
	t.Setenv("MUTATED", marker)
	tool := filepath.Join(base, "defaults")
	script := `#!/bin/sh
case "$1" in
 domains) printf 'NSGlobalDomain\n';;
 export) printf '<?xml version="1.0"?><plist version="1.0"><dict><key>unrelated</key><string>keep</string></dict></plist>';;
 *) : > "$MUTATED";;
esac
`
	if e := os.WriteFile(tool, []byte(script), 0700); e != nil {
		t.Fatal(e)
	}
	a := App{Home: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
	r := &report{}
	if e := a.restorePreferences(context.Background(), tool, snap, r); e == nil {
		t.Fatal("invalid plist accepted")
	}
	if _, e := os.Stat(marker); !os.IsNotExist(e) {
		t.Fatal("mutated before staging and validation", e)
	}
	rollback, _ := filepath.Glob(filepath.Join(home, ".local/state/dotfiles/mac-restore/rollback.*/NSGlobalDomain.plist"))
	if len(rollback) != 1 {
		t.Fatal("prior state not saved", rollback)
	}
}

func TestBrewCapturePreservesPreviousFileOnFailure(t *testing.T) {
	repo := t.TempDir()
	dest := filepath.Join(repo, "Brewfile")
	if err := os.WriteFile(dest, []byte("old inventory\n"), 0600); err != nil {
		t.Fatal(err)
	}
	bin := t.TempDir()
	t.Setenv("PATH", bin)
	brew := filepath.Join(bin, "brew")
	stub := `#!/bin/sh
for arg do
 case "$arg" in
 --describe) printf 'unsupported switch\n' >&2; exit 64 ;;
 --file=*) target=${arg#--file=} ;;
 esac
done
printf 'brew "fixture"\n' > "$target"
if [ "${FAIL_BREW:-0}" = 1 ]; then printf 'fixture diagnostic\n' >&2; exit 9; fi
`
	if err := os.WriteFile(brew, []byte(stub), 0700); err != nil {
		t.Fatal(err)
	}
	a := App{Repo: repo, JSON: true}
	t.Setenv("FAIL_BREW", "1")
	err := a.captureBrewfile(context.Background(), dest)
	if err == nil || !strings.Contains(err.Error(), "status 9") {
		t.Fatalf("missing cause: %v", err)
	}
	if raw, err := os.ReadFile(dest); err != nil || string(raw) != "old inventory\n" {
		t.Fatalf("prior capture not preserved: %s, %v", raw, err)
	}
	t.Setenv("FAIL_BREW", "0")
	if err := a.captureBrewfile(context.Background(), dest); err != nil {
		t.Fatal(err)
	}
	if raw, err := os.ReadFile(dest); err != nil || string(raw) != "brew \"fixture\"\n" {
		t.Fatalf("capture not installed: %s, %v", raw, err)
	}
}
