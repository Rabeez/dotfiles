package recovery

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/charmbracelet/huh"

	"dotbackup/internal/bookmarks"
	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

func lastBookmarkSource(state string) (string, error) {
	raw, err := safefile.ReadPrivate(filepath.Join(state, "last-published.json"), 4096)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	var last struct {
		Source string `json:"source"`
	}
	if err != nil || registry.DecodeStrictJSON(raw, &last) != nil || !bookmarks.Selector.MatchString(last.Source) || !strings.Contains(last.Source, "/") {
		return "", errors.New("invalid local last-published source; no overwrite")
	}
	return last.Source, nil
}

func chooseBookmarkSource(explicit string, sources []bookmarks.Source) (bookmarks.Source, error) {
	var matches []bookmarks.Source
	for _, s := range sources {
		if s.ID == explicit || strings.HasPrefix(s.ID, explicit+"/") {
			matches = append(matches, s)
		}
	}
	if len(matches) != 1 {
		return bookmarks.Source{}, errors.New("select an unambiguous installed bookmark profile with --browser BROWSER/PROFILE")
	}
	return matches[0], nil
}
func bookmarkGuard(previous, selected string, count int, force, empty bool) error {
	if previous != "" && previous != selected && !force {
		return errors.New("browser or profile change blocked; review the source and pass --force-browser to switch")
	}
	if count == 0 && !empty {
		return errors.New("empty bookmark tree blocked; --allow-empty is required independently of --force-browser")
	}
	return nil
}
func (a App) publishBookmarks(ctx context.Context, o Options, r *report) error {
	state := a.bookmarkState()
	remote, pass, err := a.connectBookmarkRemote(ctx, state)
	if err != nil {
		return err
	}
	return a.publishTo(ctx, remote, pass, state, o, r, a.bookmarkInputs(), a.confirm)
}

type bookmarkInputs struct {
	discover func() ([]bookmarks.Source, error)
	capture  func(context.Context, bookmarks.Source) ([]byte, int, error)
}

func (a App) bookmarkInputs() bookmarkInputs {
	return bookmarkInputs{
		discover: func() ([]bookmarks.Source, error) { return bookmarks.Discover(a.Home) },
		capture: func(ctx context.Context, s bookmarks.Source) ([]byte, int, error) {
			return bookmarks.CaptureStable(ctx, func() ([]byte, int, error) { return bookmarks.Export(s) }, 750*time.Millisecond)
		},
	}
}

func (a App) previewBookmarks(ctx context.Context, o Options, r *report) error {
	if o.Browser == "" && !a.interactive() {
		a.record(r, "Browser and profile", "manual", "Use --browser BROWSER/PROFILE to inspect a local source without a terminal", "")
		return nil
	}
	inputs := a.bookmarkInputs()
	source, err := a.pickBookmarkSource(ctx, o.Browser, "", inputs)
	if err != nil {
		return err
	}
	_, err = a.inspectBookmarkSource(ctx, o, r, source, "", inputs)
	if err == nil {
		o.Browser = source.ID
		r.applyCommand = a.bookmarkApplyCommand(o)
	}
	return err
}

func (a App) bookmarkApplyCommand(o Options) string {
	args := "backup browser" + browserFlags(o)
	if o.Browser != "" {
		args += " --browser " + shellQuote(o.Browser)
	}
	if o.ForceBrowser {
		args += " --force-browser"
	}
	if o.AllowEmpty {
		args += " --allow-empty"
	}
	return a.previewCommand(args)
}

func (a App) publishTo(ctx context.Context, remote bookmarkRemote, pass, state string, o Options, r *report, inputs bookmarkInputs, confirm func(context.Context, string) error) error {
	var current bookmarkFile
	var prior []byte
	var previous string
	if err := a.progress(ctx, "Checking the current encrypted bookmark root", func() error {
		var err error
		current, err = remote.current(ctx)
		if err != nil {
			return err
		}
		if current.FileID == "" {
			previous, err = lastBookmarkSource(state)
			return err
		}
		raw, err := remote.version(ctx, current)
		if err != nil {
			return err
		}
		prior, err = bookmarks.Unseal(raw, pass)
		if err != nil {
			return err
		}
		_, previous, _, err = bookmarks.ImportHTML(prior)
		if err != nil {
			return errors.New("cloud root is not owned by this publisher or is invalid; no overwrite")
		}
		return nil
	}); err != nil {
		return err
	}

	source, err := a.pickBookmarkSource(ctx, o.Browser, previous, inputs)
	if err != nil {
		return err
	}
	snapshot, err := a.inspectBookmarkSource(ctx, o, r, source, previous, inputs)
	if err != nil {
		return err
	}
	if !o.Apply {
		o.Browser = source.ID
		r.applyCommand = a.bookmarkApplyCommand(o)
	}
	if bytes.Equal(snapshot, prior) {
		a.record(r, "cloud root", "unchanged", "Remote tree already matches", "")
		return nil
	}
	if !o.Apply {
		return nil
	}
	if err := confirm(ctx, "Replace the entire encrypted cloud root with this local tree? B2 versions are retained."); err != nil {
		return err
	}
	lock := filepath.Join(state, "publish.lock")
	if err := os.Mkdir(lock, 0700); err != nil {
		return errors.New("another publisher is active or left a publish.lock; inspect before removing it")
	}
	defer os.Remove(lock)
	var sealed []byte
	if err := a.progress(ctx, "Rechecking and encrypting the local bookmark tree", func() error {
		now, err := inputs.discover()
		if err != nil {
			return err
		}
		again, err := chooseBookmarkSource(source.ID, now)
		if err != nil || again != source {
			return errors.New("bookmark source changed after preview; rerun")
		}
		fresh, _, err := inputs.capture(ctx, source)
		if err != nil {
			return err
		}
		if !bytes.Equal(fresh, snapshot) {
			return errors.New("local bookmark tree changed after preview; rerun")
		}
		sealed, err = bookmarks.Seal(snapshot, pass)
		return err
	}); err != nil {
		return err
	}
	if err := a.progress(ctx, "Rechecking the cloud root before upload", func() error {
		latest, err := remote.current(ctx)
		if err != nil {
			return err
		}
		if latest.FileID != current.FileID {
			return errors.New("cloud root changed after review; rerun")
		}
		return nil
	}); err != nil {
		return err
	}
	if err := a.progress(ctx, "Publishing and verifying the encrypted bookmark root", func() error {
		uploaded, err := remote.upload(ctx, sealed)
		if err != nil {
			return err
		}
		latest, err := remote.current(ctx)
		if err != nil {
			return fmt.Errorf("could not confirm the uploaded version is current; inspect B2 versions before retrying: %w", err)
		}
		if latest.FileID != uploaded.FileID {
			return errors.New("uploaded version is not current; inspect B2 versions before retrying")
		}
		return nil
	}); err != nil {
		return err
	}

	if err := safefile.WriteAtomic(filepath.Join(state, "last-published.json"), fmt.Appendf(nil, "{\"source\":%q}", source.ID)); err != nil {
		a.record(r, "last published source", "manual", "Cloud replacement verified; local source record could not be saved", "")
	}
	a.record(r, "cloud root", "verified", "Encrypted version verified; local bookmark stores were untouched", "")
	return nil
}

func (a App) pickBookmarkSource(ctx context.Context, explicit, previous string, inputs bookmarkInputs) (bookmarks.Source, error) {
	var sources []bookmarks.Source
	err := a.progress(ctx, "Finding local browser profiles", func() error { var err error; sources, err = inputs.discover(); return err })
	if err != nil {
		return bookmarks.Source{}, err
	}
	if len(sources) == 0 {
		return bookmarks.Source{}, errors.New("no supported installed browser profiles with bookmark data")
	}
	browser := explicit
	if browser == "" {
		if !a.interactive() {
			return bookmarks.Source{}, errors.New("no interactive picker; pass --browser BROWSER/PROFILE")
		}
		sort.SliceStable(sources, func(i, j int) bool { return sources[i].ID == previous && sources[j].ID != previous })
		options := make([]huh.Option[string], 0, len(sources))
		for _, s := range sources {
			options = append(options, huh.NewOption(s.Label+" ("+s.ID+")", s.ID))
		}
		form := huh.NewForm(huh.NewGroup(huh.NewSelect[string]().Title("Choose local browser and profile").Options(options...).Value(&browser))).WithInput(a.In).WithOutput(a.ErrOut)
		if err := form.RunWithContext(ctx); err != nil {
			return bookmarks.Source{}, errDeclined
		}
	}
	return chooseBookmarkSource(browser, sources)
}

func (a App) inspectBookmarkSource(ctx context.Context, o Options, r *report, source bookmarks.Source, previous string, inputs bookmarkInputs) ([]byte, error) {
	if err := bookmarkGuard(previous, source.ID, 1, o.ForceBrowser, o.AllowEmpty); err != nil {
		return nil, err
	}
	var snapshot []byte
	var count int
	if err := a.progress(ctx, "Waiting for a stable saved bookmark tree", func() error { var e error; snapshot, count, e = inputs.capture(ctx, source); return e }); err != nil {
		return nil, err
	}
	if err := bookmarkGuard(previous, source.ID, count, o.ForceBrowser, o.AllowEmpty); err != nil {
		return nil, err
	}
	a.record(r, "encrypted bookmark root", "proposed", fmt.Sprintf("%d bookmarks from %s", count, source.ID), registry.BookmarkBucket+"/"+registry.BookmarkObject)
	return snapshot, nil
}
