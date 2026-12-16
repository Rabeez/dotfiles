package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPortableDesktopAppPolicies(t *testing.T) {
	rex, err := portableRex(map[string]any{"Workspace.appearance": "system", "peerTrust": "private"})
	if err != nil || len(rex) != 1 || rex["Workspace.appearance"] != "system" {
		t.Fatal(rex, err)
	}
	pane := panePortable(map[string]any{"appearance": "system", "vaultPath": "private"})
	if len(pane) != 1 || pane["appearance"] != "system" {
		t.Fatal(pane)
	}
	music := musicPortable(map[string]any{"url": "private", "options": map[string]any{"proxy": "private", "tray": true, "themes": []any{"/Users/old/.config/youtube-music/catppuccin-latte.css"}}})
	raw, _ := json.Marshal(music)
	if bytes.Contains(raw, []byte("private")) || bytes.Contains(raw, []byte("/Users/")) || !bytes.Contains(raw, []byte("catppuccin-latte.css")) {
		t.Fatal(string(raw))
	}
}

func TestSublimeMatchesInstalledPackagesWithoutCopyingPrivateSettings(t *testing.T) {
	source := []byte(`{"installed_packages":["NeoVintageous",],"http_proxy":"private"}`)
	snapshot, err := sublimePackages(source, nil, false)
	if err != nil || bytes.Contains(snapshot, []byte("private")) {
		t.Fatal(string(snapshot), err)
	}
	restored, err := sublimePackages(snapshot, []byte(`{"installed_packages":["Other"],"http_proxy":"current"}`), true)
	if err != nil {
		t.Fatal(err)
	}
	var fields struct {
		Installed      []string `json:"installed_packages"`
		InstallMissing bool     `json:"install_missing"`
		Proxy          string   `json:"http_proxy"`
	}
	if err := json.Unmarshal(restored, &fields); err != nil || strings.Join(fields.Installed, ",") != "NeoVintageous,Other" || !fields.InstallMissing || fields.Proxy != "current" {
		t.Fatal(fields, err)
	}
}

func TestPaneBackupDoesNotCopyRuntimeFiles(t *testing.T) {
	home, dir := t.TempDir(), t.TempDir()
	live := filepath.Join(home, "Library/Application Support/Pane")
	if err := os.MkdirAll(filepath.Join(live, "Themes"), 0700); err != nil {
		t.Fatal(err)
	}
	for path, contents := range map[string]string{"settings.json": `{"appearance":"system","vaultPath":"private"}`, "Themes/Custom.css": "/* fixture */", "state.json": "private"} {
		if err := os.WriteFile(filepath.Join(live, path), []byte(contents), 0600); err != nil {
			t.Fatal(err)
		}
	}
	a := App{Home: home, Out: io.Discard, JSON: true}
	if err := a.paneSettings(context.Background(), "backup", dir, &report{}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "pane/settings.json"))
	if err != nil || bytes.Contains(raw, []byte("private")) {
		t.Fatal(string(raw), err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "pane/Themes/Custom.css")); err != nil || string(got) != "/* fixture */" {
		t.Fatal(string(got), err)
	}
	if _, err := os.Stat(filepath.Join(dir, "pane/state.json")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}

func TestElapsedLabelOmitsZeroMinutes(t *testing.T) {
	for _, tc := range []struct {
		time.Duration
		want string
	}{{0, "0sec"}, {9 * time.Second, "9sec"}, {2*time.Minute + 3*time.Second, "2min 3sec"}} {
		if got := elapsedLabel(tc.Duration); got != tc.want {
			t.Errorf("got %q; want %q", got, tc.want)
		}
	}
}
