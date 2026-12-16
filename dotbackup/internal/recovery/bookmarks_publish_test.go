package recovery

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"dotbackup/internal/bookmarks"
	"dotbackup/internal/registry"
)

func fixtureXBEL(source, title string) []byte {
	return []byte(bookmarks.XBELStart + "<!-- dotfiles-source:" + source + " -->\n<bookmark id=\"1\" href=\"https://example.test/\"><title>" + title + "</title></bookmark>\n</xbel>\n")
}

func TestNativeBookmarkPublishing(t *testing.T) {
	for _, tc := range []struct {
		name    string
		apply   bool
		want    string
		uploads int
	}{
		{"preview", false, "", 0}, {"declined", true, "declined", 0}, {"source-switch", true, "profile change", 0}, {"empty", true, "empty bookmark tree", 0}, {"local-change", true, "local bookmark tree changed", 0}, {"remote-change", true, "cloud root changed", 0}, {"bad-download", true, "upload not verified", 1}, {"publish", true, "", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const pass = "fixture only"
			const bucket = "fixture_bucket"
			local := fixtureXBEL("helium/Default", "New title")
			source := "helium/Default"
			if tc.name == "source-switch" {
				source = "chrome/Default"
			}
			prior, err := bookmarks.Seal(fixtureXBEL(source, "Previous title"), pass)
			if err != nil {
				t.Fatal(err)
			}
			current := "previous"
			objects := map[string][]byte{"previous": prior, "replacement": prior}
			uploads := 0
			metadata := func(id string) bookmarkFile {
				payload := objects[id]
				sum := sha1.Sum(payload)
				return bookmarkFile{FileID: id, FileName: registry.BookmarkObject, BucketID: bucket, Action: "upload", ContentSha1: hex.EncodeToString(sum[:]), ContentLength: int64(len(payload))}
			}
			client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				response := func(raw []byte) *http.Response {
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(raw))}
				}
				reply := func(body any) (*http.Response, error) { raw, err := json.Marshal(body); return response(raw), err }
				if req.Body != nil {
					defer req.Body.Close()
				}
				switch filepath.Base(req.URL.Path) {
				case "b2_list_file_names":
					var args map[string]any
					if err := json.NewDecoder(req.Body).Decode(&args); err != nil || args["bucketId"] != bucket || args["prefix"] != registry.BookmarkObject {
						t.Fatalf("unscoped list: %v %v", args, err)
					}
					return reply(map[string]any{"files": []bookmarkFile{metadata(current)}})
				case "b2_get_file_info":
					var args map[string]string
					if err := json.NewDecoder(req.Body).Decode(&args); err != nil {
						t.Fatal(err)
					}
					return reply(metadata(args["fileId"]))
				case "b2_download_file_by_id":
					id := req.URL.Query().Get("fileId")
					if tc.name == "bad-download" && id == "published" {
						return response(prior), nil
					}
					return response(objects[id]), nil
				case "b2_get_upload_url":
					return reply(map[string]string{"bucketId": bucket, "uploadUrl": "https://pod-000-100.backblaze.com/b2api/v4/upload", "authorizationToken": "upload-only"})
				case "upload":
					raw, err := io.ReadAll(req.Body)
					if err != nil {
						t.Fatal(err)
					}
					uploads++
					name, e := url.QueryUnescape(req.Header.Get("X-Bz-File-Name"))
					sum := sha1.Sum(raw)
					if e != nil || name != registry.BookmarkObject || req.Header.Get("Authorization") != "upload-only" || req.Header.Get("X-Bz-Content-Sha1") != hex.EncodeToString(sum[:]) {
						t.Fatal("upload scope or checksum invalid", req.Header)
					}
					plain, err := bookmarks.Unseal(raw, pass)
					if err != nil || !bytes.Equal(plain, local) {
						t.Fatalf("wrong encrypted tree: %q, %v", plain, err)
					}
					current = "published"
					objects[current] = raw
					return reply(metadata(current))
				default:
					t.Fatalf("unexpected request %s", req.URL)
					return nil, nil
				}
			})}
			remote := &b2Bookmarks{client: client, apiURL: "https://api001.backblazeb2.com", downloadURL: "https://f001.backblazeb2.com", token: "account-scoped", bucketID: bucket}
			changed := false
			inputs := bookmarkInputs{
				discover: func() ([]bookmarks.Source, error) { return []bookmarks.Source{{ID: "helium/Default"}}, nil },
				capture: func(context.Context, bookmarks.Source) ([]byte, int, error) {
					if changed {
						return fixtureXBEL("helium/Default", "Changed again"), 1, nil
					}
					if tc.name == "empty" {
						return local, 0, nil
					}
					return local, 1, nil
				},
			}
			confirm := func(context.Context, string) error {
				if !tc.apply {
					t.Fatal("preview asked for confirmation")
				}
				switch tc.name {
				case "declined":
					return errDeclined
				case "local-change":
					changed = true
				case "remote-change":
					current = "replacement"
				}
				return nil
			}
			a := App{JSON: true, Out: io.Discard, ErrOut: io.Discard}
			state := t.TempDir()
			r := &report{}
			err = a.publishTo(context.Background(), remote, pass, state, Options{Apply: tc.apply, Browser: "helium/Default"}, r, inputs, confirm)
			if (tc.want == "") != (err == nil) || err != nil && !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
			if uploads != tc.uploads {
				t.Fatalf("made %d uploads, want %d", uploads, tc.uploads)
			}
			last, e := lastBookmarkSource(state)
			if e != nil {
				t.Fatal(e)
			}
			if (last == "helium/Default") != (tc.name == "publish") {
				t.Fatalf("unexpected last-published source: %q", last)
			}
			if _, err := os.Stat(filepath.Join(state, "publish.lock")); !os.IsNotExist(err) {
				t.Fatalf("lock was not released: %v", err)
			}
		})
	}
}

func TestBookmarkPublisherAcceptsExistingConfigShape(t *testing.T) {
	raw := []byte(`{"id":"fixture-id","secret":"abc+/def=","bucketId":"fixture-bucket","passphrase":"fixture passphrase","extra":{"tag":"ignored"}}`)
	cfg, err := parseBookmarkConfig(raw)
	if err != nil || cfg.Secret != "abc+/def=" {
		t.Fatalf("valid publisher configuration rejected: %v", err)
	}
	for _, field := range []string{"secret", "passphrase", "bucketId", "id"} {
		var doc map[string]json.RawMessage
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatal(err)
		}
		delete(doc, field)
		changed, err := json.Marshal(doc)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := parseBookmarkConfig(changed); err == nil || !strings.Contains(err.Error(), field) {
			t.Fatalf("missing %s: got %v", field, err)
		}
	}
}
