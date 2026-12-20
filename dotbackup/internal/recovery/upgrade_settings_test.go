package recovery

import (
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestVLCMergeHandlesRealSectionLayout(t *testing.T) {
	const input = "[macosx] # Interface\r\n# comment\r\nmacosx-interfacestyle=1\r\n[auhal]\r\nauhal-audio-device=local-device\r\n[macosx] # video\r\nvideo=1\r\n"
	style, merged, err := vlcStyle([]byte(input), "0")
	want := strings.Replace(input, "style=1", "style=0", 1)
	if err != nil || style != "1" || string(merged) != want {
		t.Fatalf("unexpected merge %q, %v", merged, err)
	}
	if _, got, err := vlcStyle(merged, "0"); err != nil || !bytes.Equal(got, merged) {
		t.Fatal("repeat restore changed config")
	}
	if _, _, err := vlcStyle([]byte(input+"macosx-interfacestyle=1\n"), "0"); err == nil {
		t.Fatal("accepted duplicate active setting")
	}
	if _, got, err := vlcStyle(nil, "1"); err != nil || string(got) != "[macosx]\nmacosx-interfacestyle=1\n" {
		t.Fatalf("could not initialize config: %q %v", got, err)
	}
}

func TestCalibreSnapshotExcludesLibraryState(t *testing.T) {
	data, _, err := decodeAppJSON([]byte(`{"language":"en", "input_format_order":["EPUB"], "library_path":"/private", "isbndb_com_key":"synthetic", "saved_searches":{"search":"private"}}`))
	if err != nil {
		t.Fatal(err)
	}
	got, err := selectCalibre(data, calibrePolicy["global.py.json"])
	want := map[string]any{"language": "en", "input_format_order": []any{"EPUB"}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected selection %#v, %v", got, err)
	}
	data["input_format_order"] = []any{"/private/file"}
	if _, err := selectCalibre(data, calibrePolicy["global.py.json"]); err == nil {
		t.Fatal("accepted absolute path as a format")
	}
}

func TestPowerPolicyOnlyAcceptsPortableValues(t *testing.T) {
	got := parsePowerSettings("Battery Power:\n sleep 1\n hibernatefile /var/vm/image\n womp 0\nAC Power:\n displaysleep 10\n lowpowermode 1\n")
	want := powerPolicy{"AC Power": {"displaysleep": 10}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected power values %#v", got)
	}
	for _, bad := range []string{`{"AC Power":{"womp":1}}`, `{"UPS Power":{"sleep":1}}`, `{"AC Power":{"sleep":-1}}`} {
		if _, err := decodePowerSnapshot([]byte(bad)); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func TestSublimeTrackedKeysDoNotReplaceUnmanagedPreferences(t *testing.T) {
	tracked := []byte(`{"font_size":15}`)
	old := []byte(`{"font_size":12,"local_only":true}`)
	applied, err := mergeSublimePreferences(tracked, old)
	if err != nil || !bytes.Contains(applied, []byte(`"local_only": true`)) || !bytes.Contains(applied, []byte(`"font_size": 15`)) {
		t.Fatalf("unexpected merge: %s, %v", applied, err)
	}
	if twice, err := mergeSublimePreferences(tracked, applied); err != nil || !bytes.Equal(twice, applied) {
		t.Fatal("repeat restore changed config")
	}
}

func TestCorruptVLCSourcePreservesSnapshot(t *testing.T) {
	real := func() string {
		p, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	home, dir := real(), real()
	live := filepath.Join(home, "Library/Preferences/org.videolan.vlc/vlcrc")
	if err := os.MkdirAll(filepath.Dir(live), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(live, []byte("[macosx]\nmacosx-interfacestyle=unexpected\n"), 0600); err != nil {
		t.Fatal(err)
	}
	snapshot := filepath.Join(dir, "vlc-vlcrc")
	previous := []byte("[macosx]\nmacosx-interfacestyle=1\n")
	if err := os.WriteFile(snapshot, previous, 0600); err != nil {
		t.Fatal(err)
	}
	a := App{Home: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
	if err := a.vlcSettings(context.Background(), "backup", dir, &report{}); err == nil {
		t.Fatal("invalid source reported success")
	}
	if got, err := os.ReadFile(snapshot); err != nil || !bytes.Equal(previous, got) {
		t.Fatal("previous snapshot lost")
	}
	if err := os.Remove(live); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(snapshot, live); err != nil {
		t.Fatal(err)
	}
	if err := a.vlcSettings(context.Background(), "backup", dir, &report{}); err == nil {
		t.Fatal("redirected preference accepted")
	}
}

func TestNativeAppRestoreKeepsUnownedValues(t *testing.T) {
	ctx := context.Background()
	for _, app := range []string{"VLC", "calibre", "ebook-viewer"} {
		if err := closed(ctx, app); err != nil {
			t.Skip("requires the fixture app process names to be idle")
		}
	}
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	a := App{Home: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
	put := func(root, name, data string) string {
		t.Helper()
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	for _, app := range []string{"VLC", "calibre"} {
		if err := os.MkdirAll(filepath.Join(home, "Applications", app+".app"), 0700); err != nil {
			t.Fatal(err)
		}
	}
	vlc := put(home, "Library/Preferences/org.videolan.vlc/vlcrc", "[macosx]\nmacosx-interfacestyle=0\n[auhal]\nauhal-audio-device=fixture\n")
	calibre := put(home, "Library/Preferences/calibre/global.py.json", `{"language":"de","library_path":"target-library"}`)
	put(dir, "vlc-vlcrc", "[macosx]\nmacosx-interfacestyle=1\n")
	put(dir, "calibre-settings.json", `{"global.py.json":{"language":"en"}}`)
	for i := 0; i < 2; i++ {
		if err := a.vlcSettings(ctx, "restore", dir, &report{}); err != nil {
			t.Fatal(err)
		}
		if err := a.calibreSettings(ctx, "restore", dir, &report{}); err != nil {
			t.Fatal(err)
		}
	}
	got, err := os.ReadFile(vlc)
	if err != nil || string(got) != "[macosx]\nmacosx-interfacestyle=1\n[auhal]\nauhal-audio-device=fixture\n" {
		t.Fatalf("VLC settings merge: %s, %v", got, err)
	}
	prefs, _, err := optionalJSON(calibre)
	if err != nil || !reflect.DeepEqual(prefs, map[string]any{"language": "en", "library_path": "target-library"}) {
		t.Fatalf("calibre settings merge: %v, %v", prefs, err)
	}
}
