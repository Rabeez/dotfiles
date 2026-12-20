package recovery

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestOnlyDurableTerminalProfileValuesAreCaptured(t *testing.T) {
	input := map[string]any{
		"Default Window Settings": "Working",
		"Window Settings": map[string]any{"Working": map[string]any{
			"FontAntialias": true, "BackgroundImageBookmark": []byte("private"), "CommandString": "private",
		}},
	}
	selected := portablePreferences("com.apple.Terminal", input, "/old", "/new")
	want := map[string]any{"Default Window Settings": "Working", "Window Settings": map[string]any{"Working": map[string]any{"FontAntialias": true}}}
	if !reflect.DeepEqual(selected, want) {
		t.Fatalf("unexpected Terminal preferences: %#v", selected)
	}
}

func TestPortablePreferencesExcludeDesktopRuntimeState(t *testing.T) {
	for _, tc := range []struct {
		domain   string
		in, want map[string]any
	}{
		{"com.apple.dock", map[string]any{"persistent-apps": []any{"pin"}, "persistent-others": []any{"folder"}, "recent-apps": []any{"recent"}, "orientation": "left", "show-recents": false}, map[string]any{"orientation": "left", "show-recents": false}},
		{"com.apple.controlcenter", map[string]any{"MenuBarCustomizationState": []byte(`{"LastChangeDate":123}`), "BentoBoxCustomizationState": []byte(`{"LastChangeDate":456}`), "NSStatusItem Visible WiFi": true, "NSStatusItem Preferred Position WiFi": 1.0}, map[string]any{"NSStatusItem Visible WiFi": true, "NSStatusItem Preferred Position WiFi": 1.0}},
		{"com.apple.ActivityMonitor", map[string]any{"SelectedTab": 2, "ShowCategory": 100, "OpenMainWindow": true}, map[string]any{}},
	} {
		if got := portablePreferences(tc.domain, tc.in, "/old", "/new"); !reflect.DeepEqual(got, tc.want) {
			t.Fatalf("%s preferences: got %#v; want %#v", tc.domain, got, tc.want)
		}
	}
}

func TestAppDefaultsRejectUnsupportedValuesAndExcludeLocalState(t *testing.T) {
	p := appDefaultsPolicy{"Example", "example.settings", "mode:int customLang:str enable:bool"}
	raw := map[string]any{"mode": int64(1), "customLang": "en", "enable": true, "login": "private"}
	selected, err := selectAppDefaults(p, raw)
	if err != nil || len(selected) != 3 || selected["login"] != nil {
		t.Fatalf("unexpected selection %#v, %v", selected, err)
	}
	raw["customLang"] = "/private/path"
	if _, err := selectAppDefaults(p, raw); err == nil {
		t.Fatal("unexpected path passed as a language")
	}
}

func TestPinnedPackageRejectsDifferentArtifact(t *testing.T) {
	const body = "synthetic artifact"
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(body)))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, body)
	}))
	defer srv.Close()
	got, err := fetchPinnedPackage(context.Background(), srv.Client(), srv.URL, digest)
	if err != nil || string(got) != body {
		t.Fatalf("pinned response rejected: %v", err)
	}
	if got, err := fetchPinnedPackage(context.Background(), srv.Client(), srv.URL, "different"); err == nil || got != nil {
		t.Fatal("accepted unpinned artifact")
	}
}

func TestCaptureKeepsExplicitlyManagedCasks(t *testing.T) {
	prior := []byte("# dotbackup: keep\ncask \"vendorless\"\n# dotbackup: keep\ncask \"already\"\n")
	got, err := preserveExplicitCasks([]byte("cask \"already\", args: { foo: true }\nbrew \"core\"\n"), prior)
	want := "# dotbackup: keep\ncask \"already\"\nbrew \"core\"\n# dotbackup: keep\ncask \"vendorless\"\n"
	if err != nil || string(got) != want {
		t.Fatalf("lost or duplicated explicit cask intent: %s (%v)", got, err)
	}
	if _, err := preserveExplicitCasks(got, []byte("# dotbackup: keep\nbrew \"core\"\n")); err == nil {
		t.Fatal("invalid keep marker was silently discarded")
	}
}
