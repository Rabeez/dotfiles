package recovery

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"testing"
)

func TestMarkdownPreviewSettingsRoundTrip(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("requires macOS defaults")
	}
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	a := App{Home: home, JSON: true}
	snap := filepath.Join(t.TempDir(), markdownSnapshot)
	// defaults treats paths ending in Library/Preferences specially. Use
	// ordinary temporary domains so nothing resolves into real preferences.
	domains := append([]markdownDomain(nil), markdownDomains...)
	for i := range domains {
		domains[i].domain = domains[i].section
	}
	seed := func(i int, values map[string]any) {
		t.Helper()
		domain := filepath.Join(home, domains[i].domain)
		if err := os.MkdirAll(filepath.Dir(domain), 0700); err != nil {
			t.Fatal(err)
		}
		if err := savePlist(domain+".plist", values); err != nil {
			t.Fatal(err)
		}
	}
	run := func(op string) error { return a.syncMarkdownPreview(ctx, op, snap, &report{}, domains) }
	read := func(path string) []byte {
		t.Helper()
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	const tabs = "MarkdownPreview.opensDocumentsInTabs"
	const appearance = "MarkdownPreview.appearance"
	const look = savedLook + "Original"
	const private = "MarkdownPreview.analyticsInstallationID"
	seed(0, map[string]any{tabs: true, private: "synthetic-id", "ProjectNavigator.RecentFolders": []string{"synthetic-folder"}})
	seed(1, map[string]any{appearance: "dark", look: []byte(`{"layout":{},"appearance":"dark"}`), "runtime": "synthetic-state"})
	if err := run("backup"); err != nil {
		t.Fatal(err)
	}
	original := read(snap)
	selected, err := decodePlist(original)
	want := map[string]any{
		"app":    map[string]any{tabs: true},
		"shared": map[string]any{appearance: "dark", look: []byte(`{"appearance":"dark","layout":{}}`)},
	}
	if err != nil || !reflect.DeepEqual(selected, want) {
		t.Fatalf("snapshot = %#v, err = %v", selected, err)
	}
	seed(0, map[string]any{tabs: false, private: "keep-me"})
	seed(1, map[string]any{appearance: 99})
	if err := run("backup"); err == nil || !bytes.Equal(original, read(snap)) {
		t.Fatal("invalid source replaced a good snapshot or was not rejected")
	}
	sharedPath := filepath.Join(home, domains[1].domain) + ".plist"
	if err := os.Remove(sharedPath); err != nil {
		t.Fatal(err)
	}
	if err := run("backup"); err != nil || !bytes.Equal(original, read(snap)) {
		t.Fatalf("missing source changed snapshot: %v", err)
	}
	seed(1, map[string]any{appearance: "light", "runtime": "keep-this-too"})
	want["app"].(map[string]any)[private] = "unsupported"
	if err := savePlist(snap, want); err != nil {
		t.Fatal(err)
	}
	appPath := filepath.Join(home, domains[0].domain) + ".plist"
	before := read(appPath)
	if err := run("restore"); err == nil || !bytes.Equal(before, read(appPath)) {
		t.Fatal("unsafe restore was not rejected before changing live preferences")
	}
	if err := os.WriteFile(snap, original, 0600); err != nil {
		t.Fatal(err)
	}
	if err := run("restore"); err != nil {
		t.Fatal(err)
	}
	for i, expected := range []map[string]any{
		{tabs: true, private: "keep-me"},
		{appearance: "dark", look: []byte(`{"appearance":"dark","layout":{}}`), "runtime": "keep-this-too"},
	} {
		live, _, err := loadDefaults(ctx, "/usr/bin/defaults", filepath.Join(home, domains[i].domain))
		if err != nil || !reflect.DeepEqual(live, expected) {
			t.Fatalf("restored section %d = %#v, err = %v", i, live, err)
		}
	}
	if err := run("restore"); err != nil || !bytes.Equal(original, read(snap)) {
		t.Fatalf("repeated restore failed or rewrote snapshot: %v", err)
	}
}
