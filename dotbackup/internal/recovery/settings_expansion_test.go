package recovery

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestHeliumNamesAndNativeExports(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dest, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	const id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	source := filepath.Join(home, "Library/Application Support/dotbackup/helium-exports", id)
	if err := os.MkdirAll(source, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(source, "settings.xml")
	if err := os.WriteFile(file, []byte("<settings />"), 0600); err != nil {
		t.Fatal(err)
	}
	extensions := map[string]any{id: map[string]any{"manifest": map[string]any{"name": "Example extension"}, "from_webstore": true, "location": json.Number("1")}}
	a := App{Home: home}
	for i := range 2 {
		if err := a.heliumExports(context.Background(), dest, extensions); err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			if err := os.Remove(file); err != nil {
				t.Fatal(err)
			}
		}
	}
	root := filepath.Join(dest, "helium-extensions")
	raw, err := os.ReadFile(filepath.Join(root, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var entries []heliumExtension
	if err := json.Unmarshal(raw, &entries); err != nil || len(entries) != 1 || entries[0].Name != "Example extension" || entries[0].ID != id || !reflect.DeepEqual(entries[0].Exports, []string{id + "/settings.xml"}) {
		t.Fatalf("wrong manifest: %s (%v)", raw, err)
	}
	copy, err := os.ReadFile(filepath.Join(root, entries[0].Exports[0]))
	if err != nil || string(copy) != "<settings />" {
		t.Fatal("native export changed or lost")
	}
	if err := os.Symlink(filepath.Join(root, "manifest.json"), filepath.Join(source, "redirect.json")); err != nil {
		t.Fatal(err)
	}
	if err := a.heliumExports(context.Background(), dest, extensions); err == nil {
		t.Fatal("accepted symlink as an extension export")
	}
}

func TestAssociationPolicySkipsAuthSchemes(t *testing.T) {
	if !handlerKind("scheme:magnet") || !handlerKind("public.image") || handlerKind("scheme:oauth.redirect.example") || handlerKind("dyn.abcd") {
		t.Fatal("invalid file association scope")
	}
}

func TestCalibreNativeFormatsAndLocalPaths(t *testing.T) {
	if err := validateCalibreAsset("conversion/toc.py", []byte(`json:{"option":true}`)); err != nil {
		t.Fatal(err)
	}
	if err := validateCalibreAsset("templates.json", []byte(`{"destination":"/Users/private/test"}`)); err == nil {
		t.Fatal("accepted absolute target path")
	}
	if err := validateCalibreAsset("plugins/pkg.zip", []byte("invalid archive")); err == nil {
		t.Fatal("accepted invalid archive")
	}
}

func TestRetroarchMergePreservesMachineOptions(t *testing.T) {
	current := []byte("asset_directory = \"/target/local\"\nvideo_vsync = \"false\"\n")
	tracked := []byte("video_vsync = \"true\"\nfceumm_aspect = \"8:7 PAR\"\n")
	got, err := retroarchMerge(current, tracked)
	if err != nil || string(got) != "asset_directory = \"/target/local\"\nvideo_vsync = \"true\"\nfceumm_aspect = \"8:7 PAR\"\n" {
		t.Fatalf("wrong merge: %s (%v)", got, err)
	}
	if _, err := retroarchMerge(current, []byte("asset_directory = \"/source/private\"")); err == nil {
		t.Fatal("tracked file may not supply host path")
	}
}

func TestHandlerCaptureRetainsMissingBindings(t *testing.T) {
	current := map[string]string{"public.zip-archive": "local.NewArchiver"}
	previous := map[string]string{"public.zip-archive": "local.OldArchiver", "scheme:magnet": "local.Transfer"}
	if got := mergeFileHandlers(current, previous); got != 1 || current["public.zip-archive"] != "local.NewArchiver" || current["scheme:magnet"] != "local.Transfer" {
		t.Fatalf("unexpected merge: %v, retained=%d", current, got)
	}
}
