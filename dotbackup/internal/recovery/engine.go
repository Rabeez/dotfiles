package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
	"time"

	"github.com/charmbracelet/huh"
	"golang.org/x/term"

	"dotbackup/internal/bookmarks"
	"dotbackup/internal/registry"
)

// ReportedError already appears in the operation's human or JSON report.
type ReportedError struct{ Err error }

func (e *ReportedError) Error() string { return e.Err.Error() }
func (e *ReportedError) Unwrap() error { return e.Err }

var errDeclined = errors.New("declined; nothing transferred")

type event struct {
	Step   string `json:"step"`
	Status string `json:"status"`
	Detail string `json:"detail,omitempty"`
	Path   string `json:"path,omitempty"`
}
type report struct {
	applyCommand string
	elapsed      time.Duration
	Version      int     `json:"version"`
	Operation    string  `json:"operation"`
	Target       string  `json:"target,omitempty"`
	Profile      string  `json:"profile"`
	Status       string  `json:"status"`
	Events       []event `json:"events"`
}
type App struct {
	Repo, Home, Profile string
	JSON                bool
	In                  *os.File
	Out, ErrOut         io.Writer
}

func (a App) interactive() bool {
	file, ok := a.ErrOut.(*os.File)
	return ok && a.In != nil && term.IsTerminal(int(a.In.Fd())) && term.IsTerminal(int(file.Fd())) && os.Getenv("TERM") != "dumb"
}
func (a App) confirm(ctx context.Context, question string) error {
	if !a.interactive() {
		return errors.New("transfer requires interactive confirmation on a TTY")
	}
	var ok bool
	form := huh.NewForm(huh.NewGroup(huh.NewConfirm().Title(question).Affirmative("Proceed").Negative("Cancel").Value(&ok))).WithInput(a.In).WithOutput(a.ErrOut)
	if err := form.RunWithContext(ctx); err != nil || !ok {
		return errDeclined
	}
	return nil
}

func (a App) runReport(op, id string, run func(*report) error) error {
	start := time.Now()
	r := report{Version: 1, Operation: op, Target: id, Profile: a.Profile, Status: "complete", Events: []event{}}
	a.header(strings.TrimSpace(op + " " + id))
	err := run(&r)
	if err != nil {
		r.Status = "incomplete"
		status := "failed"
		if errors.Is(err, errDeclined) {
			status = "declined"
		}
		a.record(&r, "outcome", status, err.Error(), "")
	}
	r.elapsed = time.Since(start)
	if a.JSON {
		if encodeErr := json.NewEncoder(a.Out).Encode(r); encodeErr != nil {
			return encodeErr
		}
	} else {
		a.footer(r, err == nil && (r.applyCommand != "" || r.Status == "planned"))
	}
	if err != nil {
		return &ReportedError{Err: err}
	}
	return nil
}

type Options struct {
	Apply, Preview, DryRun, Online bool
	Group, Browser                 string
	ForceBrowser, AllowEmpty       bool
}

func (a App) Target(ctx context.Context, op string, t registry.Target, o Options) error {
	return a.runReport(op, t.ID, func(r *report) error {
		if o.Apply && (o.Preview || o.DryRun || o.Online) || o.Preview && o.DryRun || o.Online && (o.Preview || o.DryRun) {

			return errors.New("choose only one execution mode")
		}
		if o.Online && t.Service == "" {
			return errors.New("--online is only available for remote targets")
		}
		if (o.Browser != "" || o.ForceBrowser || o.AllowEmpty) && (op != "backup" || t.ID != "bookmarks") {
			return errors.New("browser selection flags only apply to backup bookmarks")
		}
		if o.Browser != "" && !bookmarks.Selector.MatchString(o.Browser) {
			return errors.New("invalid bookmark browser/profile selector")
		}
		if o.Group != "" {
			found := false
			for _, g := range t.Groups {
				if g.ID == o.Group {
					found = true
				}
			}
			if !found {
				return errors.New("unknown package group")
			}
		}
		if t.ID == "programming_data" {
			if _, set := os.LookupEnv("DOTFILES_B2_DEST"); set || o.Apply || o.Online {
				if _, err := registry.ProgrammingDestination(a.Repo); err != nil {
					return err
				}
			}
		}
		if !o.Apply {
			args := []string{op, t.ID}
			if o.Group != "" {
				args = append(args, "--group", o.Group)
			}
			if o.Browser != "" {
				args = append(args, "--browser", shellQuote(o.Browser))
			}
			if o.ForceBrowser {
				args = append(args, "--force-browser")
			}
			if o.AllowEmpty {
				args = append(args, "--allow-empty")
			}
			r.applyCommand = a.previewCommand(strings.Join(args, " "))
		}
		if !o.Apply && !o.Online {
			r.Status = "planned"
			a.section(t.Label)
			a.record(r, "Mode", "proposed", "Preview only; no changes or service requests", t.Source)
			for _, g := range t.Groups {
				if o.Group == "" || o.Group == g.ID {
					a.record(r, g.ID, "proposed", g.Tool, g.Inventory)
				}
			}
			switch t.ID {
			case "external_tools":
				if o.Group == "app_settings" {
					detail := "Capture portable settings and custom themes; missing sources leave earlier snapshots intact"
					if op == "restore" {
						detail = "Restore portable settings from backups; install and quit affected apps first"
					}
					a.record(r, "Portable app settings", "proposed", detail, "")
				} else if op == "backup" {
					a.record(r, "Capture", "proposed", "Refresh selected inventories and portable snapshots; keep previous files if capture fails", "")
				} else {
					a.record(r, "Restore", "proposed", "Install missing packages or apply selected settings; no Homebrew upgrades requested", "")
				}
				if o.Group == "" || o.Group == "hooks" {
					detail := "Assess installed apps and record eligible exact-build exceptions"
					if op == "restore" {
						detail = "Check app quarantine and report uncovered blockers; apply only verified saved exceptions"
					}
					a.record(r, "Gatekeeper", "proposed", detail, "")
				}
				if o.Group == "" || o.Group == "app_settings" {
					detail := "Quit before capturing portable app and theme preferences"
					if op == "restore" {
						detail = "Restore and verify portable settings; initialize Markdown Preview when needed"
					}
					a.record(r, markdownPreview, "proposed", detail, "")
					a.record(r, "Default file and URL handlers", "proposed", "Web and mail schemes and explicit registered document types", "")
				}
			case "mac_system":
				if op == "backup" {
					a.record(r, "Preference snapshots", "proposed", "Export only allowlisted keys; Finder favorites stay private", "")
				} else {
					a.record(r, "Rollback and merge", "proposed", "Save same-Mac rollback inputs before applying curated and captured keys", "")
				}
				a.record(r, "Display and screen saver", "proposed", "Capture or restore display timeout and screen-saver idle time; changing display timeout requires administrator authorization", "")
			case "programming_data":
				if op == "backup" {
					a.record(r, "Backblaze transfer", "proposed", "Copy changed files without deleting remote-only files; confirm before uploading", "")
				} else {
					a.record(r, "Isolated download", "proposed", "Verify the latest copy in a new directory; ~/Programming stays untouched", "")
				}
			case "bookmarks":
				if op == "restore" {
					a.record(r, "Isolated recovery", "proposed", "Authenticate the selected B2 version and stage XBEL and HTML for manual import", "")
				} else {
					a.record(r, "Encrypted publish", "proposed", "Review a local browser tree; --apply checks the cloud root and asks before replacing it", "")
					if err := a.previewBookmarks(ctx, o, r); err != nil {
						return err
					}
				}
			}
			if t.Service != "" {
				a.record(r, "remote preflight", "manual", "Add --online for an explicit read-only remote query", "")
			}
			return nil
		}
		if t.Confirmation == "transfer" && o.Apply && !a.interactive() {
			return errors.New("transfer requires interactive confirmation on a TTY")
		}
		switch t.ID {
		case "external_tools":
			return a.packages(ctx, op, t, o, r)
		case "mac_system":
			return a.preferences(ctx, op, t, r)
		case "programming_data":
			return a.programming(ctx, op, t, o.Apply, r)
		case "bookmarks":
			if op == "restore" {
				return a.bookmarks(ctx, o.Apply, r)
			}
			return a.publishBookmarks(ctx, o, r)
		}
		return errors.New("no registered implementation for target")
	})
}
