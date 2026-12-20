package recovery

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"dotbackup/internal/safefile"
)

// Pin the vendor's Package Control bootstrap, not an installed plugin cache.
const packageControlURL = "https://github.com/sublimehq/package_control/releases/download/4.2.8/Package.Control.sublime-package"
const packageControlSHA = "8e146f33a48e7c42e4a2e93b0f3f9fe2282e7fcbbadd9b502fef85d15f055f83"

func fetchPinnedPackage(ctx context.Context, client *http.Client, url, digest string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, errors.New("could not fetch the official Package Control release")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("official Package Control release returned HTTP %d", res.StatusCode)
	}
	const limit = 4 << 20
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(raw) > limit || fmt.Sprintf("%x", sha256.Sum256(raw)) != digest {
		return nil, errors.New("Package Control artifact did not match the pinned release; nothing installed")
	}
	return raw, nil
}

func (a App) sublimePackageControl(ctx context.Context, r *report) error {
	root := filepath.Join(a.Home, "Library/Application Support/Sublime Text")
	path := filepath.Join(root, "Installed Packages", "Package Control.sublime-package")
	if resolved, err := filepath.EvalSymlinks(root); err != nil || resolved != root {
		return errors.New("Sublime Text settings directory unavailable or redirected")
	}
	parent := filepath.Dir(path)
	if resolved, err := filepath.EvalSymlinks(parent); err == nil && resolved != parent || err != nil && !errors.Is(err, fs.ErrNotExist) {
		return errors.New("Package Control target directory unavailable or redirected")
	}
	if info, err := os.Lstat(path); err == nil {
		if !info.Mode().IsRegular() || info.Size() == 0 {
			return errors.New("existing Package Control artifact is not a nonempty regular file")
		}
		return nil
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Installing pinned Sublime Package Control", func() error {
			client := &http.Client{Timeout: 90 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) > 3 || req.URL.Scheme != "https" || !strings.EqualFold(req.URL.Host, "release-assets.githubusercontent.com") {
					return errors.New("unexpected Package Control download redirect")
				}
				return nil
			}}
			raw, err := fetchPinnedPackage(ctx, client, packageControlURL, packageControlSHA)
			if err != nil {
				return err
			}
			if err := os.MkdirAll(parent, 0700); err != nil {
				return err
			}
			if resolved, err := filepath.EvalSymlinks(parent); err != nil || resolved != parent {
				return errors.New("Package Control target changed during download")
			}
			if err := closed(ctx, "sublime_text"); err != nil {
				return err
			}
			stage, err := os.MkdirTemp(parent, ".dotbackup-package-control-")
			if err != nil {
				return err
			}
			defer os.RemoveAll(stage)
			file := filepath.Join(stage, "artifact")
			if err := safefile.WriteAtomic(file, raw); err != nil {
				return err
			}
			if err := os.Link(file, path); err != nil {
				return err
			}
			verified, err := safefile.ReadBounded(path, 4<<20)
			if err != nil || fmt.Sprintf("%x", sha256.Sum256(verified)) != packageControlSHA {
				return errors.New("could not verify installed Package Control bootstrap")
			}
			quiet.record(r, "Package Control", "verified", "Pinned bootstrap installed; Sublime loads saved package list on launch", path)
			return nil
		})
	})
}
