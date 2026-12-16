package recovery

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"dotbackup/internal/bookmarks"
)

func TestProgrammingStagingFailures(t *testing.T) {
	for _, mode := range []string{"empty", "space", "decline", "recheck", "copy", "check", "success"} {
		t.Run(mode, func(t *testing.T) {
			home := t.TempDir()
			live := filepath.Join(home, "Programming")
			if e := os.Mkdir(live, 0700); e != nil {
				t.Fatal(e)
			}
			sentinel := filepath.Join(live, "untouched")
			if e := os.WriteFile(sentinel, []byte("original"), 0600); e != nil {
				t.Fatal(e)
			}
			a := App{Home: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
			r := &report{}
			var operations []string
			run := func(_ context.Context, args ...string) ([]byte, error) {
				operations = append(operations, args[0])
				if args[0] == mode {
					return nil, errors.New("fixture failure")
				}
				if args[0] == "copy" {
					if e := os.Mkdir(args[2], 0700); e != nil {
						t.Fatal(e)
					}
				} else if !reflect.DeepEqual(args[3:], []string{"--download"}) {
					t.Fatal("expected verified check", args)
				}
				return nil, nil
			}
			space := func(string) (uint64, error) {
				if mode == "space" {
					return 0, nil
				}
				return 1024, nil
			}
			confirm := func(context.Context, string) error {
				if mode == "decline" {
					return errDeclined
				}
				return nil
			}
			recheck := func() error {
				if mode == "recheck" {
					return errors.New("fixture inventory changed")
				}
				return nil
			}
			var count int64 = 1
			if mode == "empty" {
				count = 0
			}
			e := a.restoreProgramming(context.Background(), run, "backblaze-main:fixture/Programming", count, 32, true, r, recheck, confirm, space)
			if (e == nil) != (mode == "success") {
				t.Fatalf("unexpected outcome: %v", e)
			}
			files, e := filepath.Glob(filepath.Join(home, "Programming-restore.*"))
			if e != nil {
				t.Fatal(e)
			}
			switch mode {
			case "copy", "check", "success":
				if len(files) != 1 {
					t.Fatal(files)
				}
				_, e := os.Stat(filepath.Join(files[0], "INCOMPLETE"))
				if (e == nil) != (mode != "success") {
					t.Fatalf("wrong incomplete marker: %v", e)
				}
			case "empty", "space", "decline", "recheck":
				if len(files) != 0 || len(operations) != 0 {
					t.Fatal("changed before checks", operations, files)
				}
			}
			if data, e := os.ReadFile(sentinel); e != nil || string(data) != "original" {
				t.Fatal("live directory changed")
			}
		})
	}
}

type memoryBookmarks struct {
	selects   []string
	requested string
	raw       []byte
}

func (m *memoryBookmarks) latest(context.Context) (bookmarkFile, error) {
	id := m.selects[0]
	m.selects = m.selects[1:]
	return bookmarkFile{FileID: id}, nil
}
func (m *memoryBookmarks) version(_ context.Context, f bookmarkFile) ([]byte, error) {
	m.requested = f.FileID
	return m.raw, nil
}
func (m *memoryBookmarks) upload(context.Context, []byte) (bookmarkFile, error) {
	panic("unexpected upload")
}
func (m *memoryBookmarks) current(context.Context) (bookmarkFile, error) { panic("unexpected current") }
func TestBookmarkRecoveryPinsVersion(t *testing.T) {
	data := []byte(bookmarks.XBELStart + "<!-- dotfiles-source:helium/Default -->\n</xbel>\n")
	raw, e := bookmarks.Seal(data, "fixture")
	if e != nil {
		t.Fatal(e)
	}
	for _, next := range []string{"version_a", "version_b"} {
		t.Run(next, func(t *testing.T) {
			remote := &memoryBookmarks{selects: []string{"version_a", next}, raw: raw}
			state := t.TempDir()
			a := App{JSON: true, Out: io.Discard, ErrOut: io.Discard}
			e := a.recoverBookmarks(context.Background(), remote, "fixture", state, true, &report{}, func(context.Context, string) error { return nil })
			if remote.requested != "version_a" {
				t.Fatal(remote.requested)
			}
			files, _ := filepath.Glob(filepath.Join(state, "restore-*/bookmarks.xbel"))
			if next == "version_b" {
				if e == nil || len(files) > 0 {
					t.Fatal("changed version was staged")
				}
				return
			}
			if e != nil || len(files) != 1 {
				t.Fatal(files, e)
			}
			got, e := os.ReadFile(files[0])
			if e != nil || !bytes.Equal(got, data) {
				t.Fatal("recovery output differs")
			}
			if st, e := os.Stat(files[0]); e != nil || st.Mode().Perm() != 0600 {
				t.Fatal("recovery output not private")
			}
		})
	}
}

func TestRemoteDenialReportsActionWithoutEchoingResponse(t *testing.T) {
	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusForbidden, Body: io.NopCloser(strings.NewReader("opaque-key-in-provider-response"))}, nil
	})}
	req, e := http.NewRequest(http.MethodGet, "https://example.invalid/fixture", nil)
	if e != nil {
		t.Fatal(e)
	}
	_, e = b2Response(client, req, "download bookmark version", 1024)
	if e == nil || !strings.Contains(e.Error(), "download bookmark version") || !strings.Contains(e.Error(), "access denied") || strings.Contains(e.Error(), "opaque-key") {
		t.Fatalf("unexpected diagnostic: %v", e)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
