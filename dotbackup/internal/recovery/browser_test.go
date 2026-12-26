package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"dotbackup/internal/bookmarks"
	"dotbackup/internal/registry"
)

func TestBrowserBookmarkReplacement(t *testing.T) {
	tree := []byte(bookmarks.XBELStart + `<!-- dotfiles-source:helium/Default -->
<folder id="1"><title>Bookmarks Bar</title><folder id="4"><title>Folder Café</title><bookmark id="5" href="https://example.test/fixture"><title>A &amp; B</title></bookmark></folder></folder>
<folder id="2"><title>Other Bookmarks</title></folder>
<folder id="3"><title>Mobile Bookmarks</title></folder>
</xbel>`)
	encrypted, err := bookmarks.Seal(tree, "synthetic")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"declined", "remote changed", "local changed", "account store", "replaced"} {
		t.Run(name, func(t *testing.T) {
			home, err := filepath.EvalSymlinks(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			bin := filepath.Join(home, "bin")
			profile := filepath.Join(home, heliumRoot, "Default")
			for _, dir := range []string{bin, profile} {
				if err := os.MkdirAll(dir, 0700); err != nil {
					t.Fatal(err)
				}
			}
			put := func(path string, data []byte, mode os.FileMode) {
				t.Helper()
				if err := os.WriteFile(path, data, mode); err != nil {
					t.Fatal(err)
				}
			}
			put(filepath.Join(bin, "pgrep"), []byte("#!/bin/sh\nexit 1\n"), 0700)
			t.Setenv("PATH", bin)
			old := []byte("original bookmark store")
			put(filepath.Join(profile, "Bookmarks"), old, 0600)
			put(filepath.Join(profile, "EncryptedBookmarks2"), old, 0600)
			if name == "account store" {
				put(filepath.Join(profile, "AccountBookmarks"), old, 0600)
			}
			r := &report{}
			a := App{Home: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
			selected := []string{"first", "first"}
			if name == "remote changed" {
				selected[1] = "second"
			}
			remote := &memoryBookmarks{raw: encrypted, selects: selected}
			err = a.restoreBrowserBookmarksFrom(context.Background(), profile, remote, "synthetic", r, func(context.Context, string) error {
				if name == "account store" {
					t.Fatal("unsafe profile was offered for restore")
				}
				if name == "declined" {
					return errDeclined
				}
				if name == "local changed" {
					put(filepath.Join(profile, "Bookmarks.bak"), old, 0600)
				}
				return nil
			})
			live, errRead := os.ReadFile(filepath.Join(profile, "Bookmarks"))
			if errRead != nil {
				t.Fatal(errRead)
			}
			rollbacks, _ := filepath.Glob(filepath.Join(home, ".local/state/dotbackup/browser/bookmarks-rollback.*"))
			if name != "replaced" {
				if err == nil || !bytes.Equal(live, old) || len(rollbacks) != 0 {
					t.Fatalf("failed to stop before writes: %v", err)
				}
				return
			}
			if err != nil || remote.requested != "first" || len(rollbacks) != 1 {
				t.Fatalf("restore not verified: %v", err)
			}
			for _, file := range []string{"Bookmarks", "EncryptedBookmarks2"} {
				prior, err := os.ReadFile(filepath.Join(rollbacks[0], file))
				if err != nil || !bytes.Equal(prior, old) {
					t.Fatal("lost rollback input", file, err)
				}
			}
			if _, err := os.Stat(filepath.Join(profile, "EncryptedBookmarks2")); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("stale encrypted store can override replacement")
			}
			exported, count, err := bookmarks.Export(bookmarks.Source{ID: "helium/Default", Path: profile})
			if err != nil || count != 1 || !bytes.Contains(exported, []byte("A &amp; B")) {
				t.Fatalf("native tree round trip failed: %v (%d links)", err, count)
			}
		})
	}
}

func TestHeliumExtensionInputsAndSelectiveRestore(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	const id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	profile := filepath.Join(home, "Default")
	root := filepath.Join(home, "helium-extensions")
	for _, dir := range []string{profile, filepath.Join(root, id)} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	write := func(path, data string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(profile, "Secure Preferences"), `{}`)
	write(filepath.Join(root, id, "options.json"), `{"synthetic":true}`)
	manifest := filepath.Join(root, "manifest.json")
	good := heliumExtension{Name: "Fixture", ID: id, Source: "web-store", WebStore: heliumStore + id, Exports: []string{id + "/options.json"}}
	for _, rel := range []string{id + "/options.json", "../options.json", id + "/missing.json"} {
		ext := good
		ext.Exports = []string{rel}
		raw, _ := json.Marshal([]heliumExtension{ext})
		write(manifest, string(raw))
		entries, err := readHeliumExtensions(context.Background(), home)
		if rel != good.Exports[0] {
			if err == nil {
				t.Fatal("invalid export accepted", rel)
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		a := App{JSON: true, Home: home, Out: io.Discard}
		r := &report{}
		if err := a.browserExtensions(context.Background(), "restore", home, profile, entries, false, r); err != nil {
			t.Fatal(err)
		}
		got, _ := json.Marshal(r.Events)
		for _, want := range []string{"verified", "manual", good.WebStore, "options.json"} {
			if !strings.Contains(string(got), want) {
				t.Fatal("missing restore guidance", want)
			}
		}
	}
	m, err := registry.Load("../../..")
	if err != nil {
		t.Fatal(err)
	}
	browser, _ := m.Lookup("browser")
	local := Options{Only: []string{"settings", "extensions"}}
	if err := validateBrowserOptions(browser, "restore", local); err != nil || local.browserPart("bookmarks") {
		t.Fatal("local selection included network", err)
	}
	local.Online = true
	if validateBrowserOptions(browser, "restore", local) == nil {
		t.Fatal("online accepted without bookmarks")
	}
}
