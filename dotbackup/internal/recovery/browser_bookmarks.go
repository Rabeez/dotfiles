package recovery

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"dotbackup/internal/bookmarks"
	"dotbackup/internal/safefile"
)

var browserBookmarkFiles = []string{"Bookmarks", "Bookmarks.bak", "EncryptedBookmarks", "EncryptedBookmarks.bak", "EncryptedBookmarks2", "EncryptedBookmarks2.bak"}

func (a App) browserRollback(label string) (string, error) {
	root, err := plainSettingsPath(a.Home, ".local/state/dotbackup/browser")
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return "", err
	}
	return os.MkdirTemp(root, label+"-rollback.")
}

func bookmarkInputsAt(profile string) (map[string][]byte, error) {
	// Separate account stores cannot be replaced safely using a flattened XBEL.
	for _, pattern := range []string{"*Account*Bookmark*", "*Bookmark*Account*"} {
		entries, err := filepath.Glob(filepath.Join(profile, pattern))
		if err != nil || len(entries) > 0 {
			return nil, errors.New("Helium profile has account bookmarks; use --stage-bookmarks instead")
		}
	}
	original := map[string][]byte{}
	for _, name := range browserBookmarkFiles {
		path := filepath.Join(profile, name)
		st, err := os.Lstat(path)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil || !st.Mode().IsRegular() {
			return nil, fmt.Errorf("cannot safely read Helium %s", name)
		}
		raw, err := safefile.ReadBounded(path, bookmarks.MaxPayload)
		if err != nil {
			return nil, fmt.Errorf("cannot safely read Helium %s", name)
		}
		original[name] = raw
	}
	return original, nil
}

func sameBookmarkInputs(a, b map[string][]byte) bool {
	if len(a) != len(b) {
		return false
	}
	for key, raw := range a {
		got, exists := b[key]
		if !exists || !bytes.Equal(raw, got) {
			return false
		}
	}
	return true
}

func (a App) restoreBrowserBookmarks(ctx context.Context, profile string, r *report) error {
	remote, pass, err := a.connectBookmarkRemote(ctx, a.bookmarkState())
	if err != nil {
		return err
	}
	return a.restoreBrowserBookmarksFrom(ctx, profile, remote, pass, r, a.confirm)
}

func (a App) restoreBrowserBookmarksFrom(ctx context.Context, profile string, remote bookmarkRemote, pass string, r *report, confirm func(context.Context, string) error) error {
	var pinned bookmarkFile
	var next []byte
	var source string
	var links int
	var originals map[string][]byte
	if err := a.progress(ctx, "Authenticating the bookmark version and checking the closed Helium profile", func() error {
		if err := closed(ctx, "Helium"); err != nil {
			return err
		}
		var err error
		originals, err = bookmarkInputsAt(profile)
		if err != nil {
			return err
		}
		pinned, err = remote.latest(ctx)
		if err != nil {
			return err
		}
		raw, err := remote.version(ctx, pinned)
		if err != nil {
			return err
		}
		content, err := bookmarks.Unseal(raw, pass)
		if err != nil {
			return err
		}
		next, source, links, err = bookmarks.ChromiumRestore(content, time.Now())
		return err
	}); err != nil {
		return err
	}
	a.record(r, "Helium bookmark replacement", "proposed", fmt.Sprintf("%d links from %s; version %s; replace all three local bookmark roots", links, source, pinned.FileID), profile)
	if err := confirm(ctx, "Replace the selected Helium profile's bookmarks after saving private rollback copies?"); err != nil {
		return err
	}
	var rollback string
	err := a.progress(ctx, "Rechecking the bookmark version and replacing Helium bookmarks with rollback", func() error {
		now, err := remote.latest(ctx)
		if err != nil {
			return err
		}
		if now.FileID != pinned.FileID {
			return errors.New("bookmark version changed after review; rerun")
		}
		for _, path := range []string{profile, filepath.Dir(profile)} {
			if !regularDir(path) {
				return errors.New("Helium profile changed after review")
			}
		}
		if err := closed(ctx, "Helium"); err != nil {
			return err
		}
		current, err := bookmarkInputsAt(profile)
		if err != nil {
			return err
		}
		if !sameBookmarkInputs(originals, current) {
			return errors.New("Helium bookmarks changed after review; rerun")
		}
		rollback, err = a.browserRollback("bookmarks")
		if err != nil {
			return err
		}
		return a.replaceBrowserBookmarkFiles(ctx, profile, rollback, originals, next)
	})
	if rollback != "" {
		a.record(r, "Helium bookmark rollback", "saved", "Prior local bookmark stores; keep private", rollback)
	}
	if err != nil {
		return err
	}
	a.record(r, "Helium bookmarks", "verified", "Replacement read back; open Helium to review the three roots", profile)
	return nil
}

func (a App) replaceBrowserBookmarkFiles(ctx context.Context, profile, rollback string, originals map[string][]byte, next []byte) error {
	for _, name := range browserBookmarkFiles {
		raw, exists := originals[name]
		path := filepath.Join(rollback, name)
		if !exists {
			path += ".absent"
		}
		if err := safefile.WriteAtomic(path, raw); err != nil {
			return fmt.Errorf("could not stage prior %s; no browser files changed", name)
		}
	}
	if err := closed(ctx, "Helium"); err != nil {
		return err
	}
	current, err := bookmarkInputsAt(profile)
	if err != nil || !sameBookmarkInputs(originals, current) {
		return errors.New("Helium bookmarks changed while staging; no browser files changed")
	}
	var touched []string
	apply := func() error {
		if err := safefile.ReplaceRegular(filepath.Join(profile, "Bookmarks"), next); err != nil {
			return err
		}
		touched = append(touched, "Bookmarks")
		for _, name := range browserBookmarkFiles[1:] {
			if _, ok := originals[name]; !ok {
				continue
			}
			if err := os.Remove(filepath.Join(profile, name)); err != nil {
				return err
			}
			touched = append(touched, name)
		}
		current, err := bookmarkInputsAt(profile)
		if err != nil || !sameBookmarkInputs(current, map[string][]byte{"Bookmarks": next}) {
			return errors.New("bookmark readback did not match the replacement")
		}
		return nil
	}
	if err := apply(); err != nil {
		if closed(context.WithoutCancel(ctx), "Helium") != nil {
			return errors.New("bookmark replacement incomplete; quit Helium and use the private rollback copies")
		}
		ok := true
		for i := len(touched) - 1; i >= 0; i-- {
			name := touched[i]
			path := filepath.Join(profile, name)
			if raw, exists := originals[name]; exists {
				ok = (safefile.ReplaceRegular(path, raw) == nil) && ok
			} else {
				ok = (os.Remove(path) == nil) && ok
			}
		}
		if !ok {
			return errors.New("bookmark replacement and rollback incomplete; exact originals saved privately")
		}
		return fmt.Errorf("bookmark replacement failed; original stores restored: %w", err)
	}
	return nil
}
