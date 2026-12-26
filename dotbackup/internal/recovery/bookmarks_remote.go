package recovery

import (
	"bytes"
	"context"
	"crypto/sha1"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"dotbackup/internal/bookmarks"
	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

const authorizeURL = "https://api.backblazeb2.com/b2api/v4/b2_authorize_account"

var b2Version = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,250}$`)
var b2Endpoint = regexp.MustCompile(`^(?:api[0-9]+|f[0-9]+|pod-[0-9-]+)\.(?:backblazeb2|backblaze)\.com$`)

type bookmarkConfig struct{ ID, Secret, BucketID, Passphrase string }
type bookmarkFile struct {
	FileID, FileName, BucketID, Action, ContentSha1 string
	ContentLength, UploadTimestamp                  int64
}
type b2Bookmarks struct {
	client                               *http.Client
	apiURL, downloadURL, token, bucketID string
}
type bookmarkRemote interface {
	latest(context.Context) (bookmarkFile, error)
	current(context.Context) (bookmarkFile, error)
	version(context.Context, bookmarkFile) ([]byte, error)
	upload(context.Context, []byte) (bookmarkFile, error)
}

func (a App) bookmarkState() string {
	return filepath.Join(a.Home, "Library/Application Support/dotfiles-bookmarks")
}

// The publisher config accepts extra metadata and uses the application key
// verbatim as the password in HTTP Basic auth, not as an rclone config value.
func parseBookmarkConfig(raw []byte) (bookmarkConfig, error) {
	var config bookmarkConfig
	var fields map[string]json.RawMessage
	if err := registry.DecodeStrictJSON(raw, &fields); err != nil || fields == nil {
		return config, errors.New("publisher.json must be a JSON object with unique keys")
	}
	for key, dest := range map[string]*string{"id": &config.ID, "secret": &config.Secret, "bucketId": &config.BucketID, "passphrase": &config.Passphrase} {
		if json.Unmarshal(fields[key], dest) != nil || strings.TrimSpace(*dest) == "" {
			return bookmarkConfig{}, fmt.Errorf("publisher.json: %s must be a nonempty string", key)
		}
	}
	if !credentialField(config.ID) {
		return bookmarkConfig{}, errors.New("publisher.json: invalid B2 application key ID")
	}
	if len(config.Secret) > 1024 || strings.IndexFunc(config.Secret, unicode.IsControl) >= 0 {
		return bookmarkConfig{}, errors.New("publisher.json: invalid B2 application key secret")
	}
	if !b2Version.MatchString(config.BucketID) {
		return bookmarkConfig{}, errors.New("publisher.json: invalid B2 bucket ID")
	}
	return config, nil
}

func connectBookmarks(ctx context.Context, path string) (bookmarkRemote, string, error) {
	raw, err := safefile.ReadPrivate(filepath.Join(path, "publisher.json"), 64<<10)
	if err != nil {
		return nil, "", errors.New("bookmark publisher requires a user-owned private publisher.json; see the bookmarks guide")
	}
	config, err := parseBookmarkConfig(raw)
	if err != nil {
		return nil, "", err
	}
	transport := &http.Transport{Proxy: http.ProxyFromEnvironment, TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}, DisableKeepAlives: true}
	client := &http.Client{Transport: transport, Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(ctx, "GET", authorizeURL, nil)
	if err != nil {
		return nil, "", err
	}
	req.SetBasicAuth(config.ID, config.Secret)
	data, err := b2Response(client, req, "authorize bookmark key", 1<<20)
	if err != nil {
		return nil, "", err
	}
	var auth struct {
		AuthorizationToken string
		APIInfo            struct {
			StorageAPI struct {
				APIURL, DownloadURL string
				Allowed             struct {
					NamePrefix   string
					Capabilities []string
					Buckets      []struct{ ID, Name string }
				}
			}
		}
	}
	if json.Unmarshal(data, &auth) != nil {
		return nil, "", errors.New("invalid B2 authorization response")
	}
	scoped := auth.APIInfo.StorageAPI
	allowed := scoped.Allowed
	caps := slices.Clone(allowed.Capabilities)
	slices.Sort(caps)
	if allowed.NamePrefix != registry.BookmarkObject || len(allowed.Buckets) != 1 || allowed.Buckets[0].ID != config.BucketID || allowed.Buckets[0].Name != registry.BookmarkBucket || !slices.Equal(caps, []string{"listFiles", "readFiles", "writeFiles"}) {
		return nil, "", errors.New("B2 publisher key must be restricted to the bookmark bucket, exact object prefix, and only list/read/write capabilities")
	}
	if auth.AuthorizationToken == "" || !validB2URL(scoped.APIURL, false) || !validB2URL(scoped.DownloadURL, false) {
		return nil, "", errors.New("unexpected B2 storage endpoints")
	}
	return &b2Bookmarks{client, scoped.APIURL, scoped.DownloadURL, auth.AuthorizationToken, config.BucketID}, config.Passphrase, nil
}

func validB2URL(raw string, allowPath bool) bool {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.Host != u.Hostname() || u.User != nil || u.RawQuery != "" || u.Fragment != "" || !b2Endpoint.MatchString(u.Hostname()) {
		return false
	}
	if allowPath {
		return strings.HasPrefix(u.EscapedPath(), "/b2api/") || strings.HasPrefix(u.EscapedPath(), "/b2/")
	}
	return u.Path == ""
}
func b2Response(client *http.Client, req *http.Request, action string, limit int64) ([]byte, error) {
	resp, err := client.Do(req)
	if err != nil {
		if req.Context().Err() != nil {
			return nil, req.Context().Err()
		}
		if strings.Contains(strings.ToLower(err.Error()), "certificate") {
			return nil, fmt.Errorf("%s: TLS certificate verification failed", action)
		}
		return nil, fmt.Errorf("%s: B2 service unreachable or request timed out", action)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		switch resp.StatusCode {
		case 401:
			return nil, fmt.Errorf("%s: authentication failed", action)
		case 403:
			return nil, fmt.Errorf("%s: access denied", action)
		}
		return nil, fmt.Errorf("%s: HTTP %d (no automatic retry)", action, resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, fmt.Errorf("%s: incomplete or oversized response", action)
	}
	return data, nil
}
func (b *b2Bookmarks) call(ctx context.Context, name string, payload, out any) error {
	raw, e := json.Marshal(payload)
	if e != nil {
		return e
	}
	req, e := http.NewRequestWithContext(ctx, "POST", b.apiURL+"/b2api/v4/"+name, bytes.NewReader(raw))
	if e != nil {
		return e
	}
	req.Header.Set("Authorization", b.token)
	req.Header.Set("Content-Type", "application/json")
	data, e := b2Response(b.client, req, name, 2<<20)
	if e != nil {
		return e
	}
	if json.Unmarshal(data, out) != nil {
		return errors.New("invalid B2 metadata response")
	}
	return nil
}
func (b *b2Bookmarks) latest(ctx context.Context) (bookmarkFile, error) {
	params := map[string]any{"bucketId": b.bucketID, "prefix": registry.BookmarkObject, "maxFileCount": 40}
	for range 20 {
		var page struct {
			Files                    []bookmarkFile
			NextFileName, NextFileID string
		}
		if err := b.call(ctx, "b2_list_file_versions", params, &page); err != nil {
			return bookmarkFile{}, err
		}
		for _, f := range page.Files {
			if f.FileName == registry.BookmarkObject && f.Action == "upload" {
				if !b2Version.MatchString(f.FileID) {
					return bookmarkFile{}, errors.New("invalid latest bookmark version")
				}
				return f, nil
			}
		}
		if page.NextFileName != registry.BookmarkObject {
			return bookmarkFile{}, errors.New("no uploaded versions found for the bookmark object")
		}
		if !b2Version.MatchString(page.NextFileID) || page.NextFileID == params["startFileId"] {
			return bookmarkFile{}, errors.New("invalid bookmark version pagination")
		}
		params["startFileName"], params["startFileId"] = page.NextFileName, page.NextFileID
	}
	return bookmarkFile{}, errors.New("could not resolve latest uploaded bookmark version within listing limit")
}
func (b *b2Bookmarks) current(ctx context.Context) (bookmarkFile, error) {
	var page struct{ Files []bookmarkFile }
	if err := b.call(ctx, "b2_list_file_names", map[string]any{"bucketId": b.bucketID, "prefix": registry.BookmarkObject, "maxFileCount": 1}, &page); err != nil {
		return bookmarkFile{}, err
	}
	if len(page.Files) == 0 || page.Files[0].FileName != registry.BookmarkObject {
		return bookmarkFile{}, nil
	}
	f := page.Files[0]
	if !b2Version.MatchString(f.FileID) {
		return bookmarkFile{}, errors.New("invalid current bookmark version")
	}
	return f, nil
}
func (b *b2Bookmarks) version(ctx context.Context, selected bookmarkFile) ([]byte, error) {
	if !b2Version.MatchString(selected.FileID) {
		return nil, errors.New("invalid bookmark version ID")
	}
	var f bookmarkFile
	if err := b.call(ctx, "b2_get_file_info", map[string]string{"fileId": selected.FileID}, &f); err != nil {
		return nil, err
	}
	if f.BucketID != b.bucketID || f.FileName != registry.BookmarkObject || f.FileID != selected.FileID || f.Action != "upload" || f.ContentLength < 1 || f.ContentLength > bookmarks.MaxPayload {
		return nil, errors.New("selected version is outside the bookmark object boundary or invalid")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", b.downloadURL+"/b2api/v4/b2_download_file_by_id?fileId="+url.QueryEscape(f.FileID), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", b.token)
	data, err := b2Response(b.client, req, "download selected bookmark version", bookmarks.MaxPayload)
	if err != nil {
		return nil, err
	}
	sum := sha1.Sum(data)
	if int64(len(data)) != f.ContentLength || hex.EncodeToString(sum[:]) != f.ContentSha1 {
		return nil, errors.New("downloaded bookmark version does not match B2 metadata")
	}
	return data, nil
}
func (b *b2Bookmarks) upload(ctx context.Context, raw []byte) (bookmarkFile, error) {
	var endpoint struct{ UploadURL, AuthorizationToken, BucketID string }
	if err := b.call(ctx, "b2_get_upload_url", map[string]string{"bucketId": b.bucketID}, &endpoint); err != nil {
		return bookmarkFile{}, err
	}
	if endpoint.BucketID != b.bucketID || endpoint.AuthorizationToken == "" || !validB2URL(endpoint.UploadURL, true) {
		return bookmarkFile{}, errors.New("invalid bookmark upload endpoint")
	}
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint.UploadURL, bytes.NewReader(raw))
	if err != nil {
		return bookmarkFile{}, err
	}
	// Disallow replay by the HTTP client as well as redirects.
	req.GetBody = nil
	req.Header.Set("Authorization", endpoint.AuthorizationToken)
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("X-Bz-File-Name", strings.ReplaceAll(url.QueryEscape(registry.BookmarkObject), "+", "%20"))
	sum := sha1.Sum(raw)
	req.Header.Set("X-Bz-Content-Sha1", hex.EncodeToString(sum[:]))
	data, err := b2Response(b.client, req, "upload encrypted bookmark root", 1<<20)
	if err != nil {
		return bookmarkFile{}, err
	}
	var f bookmarkFile
	if json.Unmarshal(data, &f) != nil || f.FileName != registry.BookmarkObject || f.BucketID != b.bucketID || !b2Version.MatchString(f.FileID) {
		return f, errors.New("upload not verified; inspect B2 versions before retrying")
	}
	got, err := b.version(ctx, f)
	if err != nil || !bytes.Equal(raw, got) {
		return f, errors.New("upload not verified; inspect B2 versions before retrying")
	}
	return f, nil
}

func (a App) connectBookmarkRemote(ctx context.Context, state string) (bookmarkRemote, string, error) {
	var remote bookmarkRemote
	var pass string
	err := a.progress(ctx, "Authorizing the Backblaze bookmark connection", func() error {
		var err error
		remote, pass, err = connectBookmarks(ctx, state)
		return err
	})
	return remote, pass, err
}

func (a App) bookmarks(ctx context.Context, apply bool, r *report) error {
	state := a.bookmarkState()
	remote, pass, err := a.connectBookmarkRemote(ctx, state)
	if err != nil {
		return err
	}
	return a.recoverBookmarks(ctx, remote, pass, state, apply, r, a.confirm)
}

func (a App) recoverBookmarks(ctx context.Context, remote bookmarkRemote, pass, state string, apply bool, r *report, confirm func(context.Context, string) error) error {
	var selected bookmarkFile
	err := a.progress(ctx, "Resolving latest recoverable bookmark version", func() error { var e error; selected, e = remote.latest(ctx); return e })
	if err != nil {
		return err
	}
	a.record(r, "latest recoverable version", "inspected", selected.FileID, "")
	if !apply {
		return nil
	}
	var content []byte
	err = a.progress(ctx, "Authenticating encrypted bookmark version", func() error {
		encrypted, e := remote.version(ctx, selected)
		if e != nil {
			return e
		}
		content, e = bookmarks.Unseal(encrypted, pass)
		return e
	})
	if err != nil {
		return err
	}
	html, source, count, err := bookmarks.ImportHTML(content)
	if err != nil {
		return err
	}
	a.record(r, "bookmark staging", "proposed", fmt.Sprintf("%d links from %s; no browser changes", count, source), state)
	if err := confirm(ctx, "Save verified XBEL and importable HTML to a private recovery directory?"); err != nil {
		return err
	}
	var dir string
	if err := a.progress(ctx, "Rechecking the bookmark version and saving verified recovery files", func() error {
		latest, err := remote.latest(ctx)
		if err != nil {
			return err
		}
		if latest.FileID != selected.FileID {
			return errors.New("bookmark version changed after review; rerun")
		}
		dir, err = os.MkdirTemp(state, "restore-")
		if err != nil {
			return errors.New("bookmark recovery destination is not writable")
		}
		for name, data := range map[string][]byte{"bookmarks.xbel": content, "bookmarks.html": html} {
			if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
				_ = os.RemoveAll(dir)
				return errors.New("could not write private bookmark recovery outputs")
			}
		}
		return nil
	}); err != nil {
		return err
	}
	a.record(r, "staged bookmarks", "verified", "Import the HTML manually if desired; browser data was not modified", dir)
	return nil
}
