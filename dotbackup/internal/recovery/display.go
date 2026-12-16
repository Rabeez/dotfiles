package recovery

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/progress"
	"github.com/charmbracelet/bubbles/spinner"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"
	"golang.org/x/term"
)

var (
	accent  = lipgloss.AdaptiveColor{Light: "62", Dark: "147"}
	success = lipgloss.AdaptiveColor{Light: "28", Dark: "114"}
	warning = lipgloss.AdaptiveColor{Light: "94", Dark: "221"}
	failure = lipgloss.AdaptiveColor{Light: "124", Dark: "203"}
	info    = lipgloss.AdaptiveColor{Light: "25", Dark: "117"}
)

func terminalFile(w io.Writer) *os.File {
	if f, ok := w.(*os.File); ok && os.Getenv("TERM") != "dumb" && term.IsTerminal(int(f.Fd())) {
		return f
	}
	return nil
}
func styleFor(w io.Writer) lipgloss.Style {
	if f := terminalFile(w); f != nil {
		return lipgloss.NewRenderer(f).NewStyle()
	}
	return lipgloss.NewRenderer(io.Discard).NewStyle()
}
func (a App) header(text string) {
	if a.JSON {
		return
	}
	base := styleFor(a.Out)
	fmt.Fprintln(a.Out, base.Bold(true).Foreground(accent).Render(text))
	if terminalFile(a.Out) != nil {
		fmt.Fprintln(a.Out, base.Faint(true).Render(strings.Repeat("─", 32)))
	}
}
func (a App) section(label string) {
	if a.JSON {
		return
	}
	fmt.Fprintln(a.Out, "\n"+styleFor(a.Out).Bold(true).Foreground(accent).Render(label))
}
func statusStyle(base lipgloss.Style, status string) lipgloss.Style {
	switch status {
	case "saved", "applied", "installed", "verified", "complete", "valid":
		return base.Foreground(success)
	case "failed", "blocked", "incomplete":
		return base.Foreground(failure).Bold(true)
	case "manual", "unavailable":
		return base.Foreground(warning)
	case "skipped", "declined", "unchanged":
		return base.Faint(true)
	default:
		return base.Foreground(info)
	}
}
func (a App) record(r *report, step, status, detail, path string) {
	row := event{step, status, detail, path}
	r.Events = append(r.Events, row)
	a.renderEvent(row)
}
func (a App) renderEvent(row event) {
	if a.JSON {
		return
	}
	base := styleFor(a.Out)
	// Keep destinations secondary and use paths relative to the checkout where possible.
	path := row.Path
	if a.Repo != "" && strings.HasPrefix(path, a.Repo+string(filepath.Separator)) {
		path = strings.TrimPrefix(path, a.Repo+string(filepath.Separator))
	} else if a.Home != "" && strings.HasPrefix(path, a.Home+string(filepath.Separator)) {
		path = "~" + strings.TrimPrefix(path, a.Home)
	}
	fmt.Fprintf(a.Out, "  %s  %s", statusStyle(base, row.Status).Render(fmt.Sprintf("%-11s", row.Status)), base.Bold(true).Render(row.Step))
	if row.Detail != "" {
		detail := base.Faint(true)
		if row.Status == "failed" || row.Status == "blocked" || row.Status == "manual" {
			detail = base
		}
		fmt.Fprintf(a.Out, "  %s", detail.Render(row.Detail))
	}
	if path != "" {
		fmt.Fprintf(a.Out, "  %s", base.Faint(true).Render("· "+path))
	}
	fmt.Fprintln(a.Out)
}
func (a App) footer(r report, preview bool) {
	counts := map[string]int{}
	for _, row := range r.Events {
		if row.Step != "outcome" {
			counts[row.Status]++
		}
	}
	base := styleFor(a.Out)
	var parts []string
	for _, status := range []string{"saved", "applied", "installed", "verified", "skipped", "manual", "blocked", "failed"} {
		if n := counts[status]; n > 0 {
			parts = append(parts, statusStyle(base, status).Render(fmt.Sprintf("%d %s", n, status)))
		}
	}
	fmt.Fprintln(a.Out, "\n"+base.Faint(true).Render(strings.Repeat("─", 32)))
	fmt.Fprint(a.Out, statusStyle(base, r.Status).Bold(true).Render("Summary: "+r.Status))
	if len(parts) > 0 {
		fmt.Fprint(a.Out, "  "+strings.Join(parts, "  ·  "))
	}
	fmt.Fprintln(a.Out)
	fmt.Fprintln(a.Out, base.Faint(true).Render("Time taken: "+elapsedLabel(r.elapsed)))
	if preview {
		a.previewFooter(r.applyCommand)
	}
}

type stepDone struct{ err error }
type indicator struct {
	spinner spinner.Model
	name    string
	work    func() error
	result  error
	done    bool
}

func (m indicator) Init() tea.Cmd {
	return tea.Batch(m.spinner.Tick, func() tea.Msg { return stepDone{m.work()} })
}
func (m indicator) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch t := msg.(type) {
	case stepDone:
		m.done = true
		m.result = t.err
		return m, tea.Quit
	case spinner.TickMsg:
		var cmd tea.Cmd
		m.spinner, cmd = m.spinner.Update(t)
		return m, cmd
	}
	return m, nil
}
func (m indicator) View() string {
	if m.done {
		return ""
	}
	return "  " + m.spinner.View() + "  " + m.name
}
func (a App) progress(ctx context.Context, name string, work func() error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if a.JSON {
		return work()
	}
	if terminalFile(a.ErrOut) == nil {
		fmt.Fprintln(a.ErrOut, name+"…")
		return work()
	}
	spin := spinner.New(spinner.WithSpinner(spinner.Dot), spinner.WithStyle(styleFor(a.ErrOut).Foreground(accent)))
	model := indicator{spinner: spin, name: name, work: work}
	result, err := tea.NewProgram(model, tea.WithOutput(a.ErrOut), tea.WithInput(nil), tea.WithoutSignalHandler()).Run()
	if err != nil {
		return err
	}
	return result.(indicator).result
}

// bufferedProgress keeps outcome rows from interrupting an active spinner or bar.
// The workflow still records its usual events, which are rendered after cleanup.
func (a App) bufferedProgress(r *report, run func(App) error) error {
	quiet := a
	quiet.Out = io.Discard
	start := len(r.Events)
	err := run(quiet)
	for _, row := range r.Events[start:] {
		a.renderEvent(row)
	}
	return err
}

// counted updates once per planned item, not on a timer. A failed phase never
// renders 100% unless all planned items were actually processed.
func (a App) counted(r *report, title string, total int, run func(App, func(string)) error) error {
	f := terminalFile(a.ErrOut)
	if a.JSON || f == nil || total == 0 {
		if !a.JSON && total > 0 {
			fmt.Fprintf(a.ErrOut, "%s (%d steps)…\n", title, total)
		}
		return run(a, func(string) {})
	}
	return a.bufferedProgress(r, func(quiet App) error {
		renderer := lipgloss.NewRenderer(f)
		base := renderer.NewStyle()
		done := 0
		draw := func(label string) {
			width, _, err := term.GetSize(int(f.Fd()))
			if err != nil || width == 0 {
				width = 80
			}
			bar := progress.New(progress.WithWidth(max(4, min(22, width/4))), progress.WithoutPercentage(), progress.WithSolidFill("147"), progress.WithColorProfile(renderer.ColorProfile()))
			line := fmt.Sprintf("  %s  %d/%d  %s", bar.ViewAs(float64(done)/float64(total)), done, total, label)
			fmt.Fprint(f, "\r\x1b[2K"+ansi.Truncate(line, max(1, width-1), "…"))
		}
		fmt.Fprintln(f, "  "+base.Foreground(info).Render(title))

		err := run(quiet, func(label string) { draw(label); done++ })
		if err == nil && done == total {
			draw("Processed")
			fmt.Fprintln(f)
		} else {
			fmt.Fprint(f, "\r\x1b[2K")
		}
		return err
	})
}

func (a App) previewFooter(command string) {
	if a.JSON {
		return
	}
	base := styleFor(a.Out)
	if command == "" {
		fmt.Fprintln(a.Out, base.Faint(true).Render("Apply is unavailable for this plan."))
		return
	}
	fmt.Fprintf(a.Out, "%s %s\n", base.Faint(true).Render("To apply:"), base.Foreground(accent).Bold(true).Render(command))
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "'\"'\"'") + "'"
}

func (a App) previewCommand(args string) string {
	prefix := "dotbackup"
	if a.Repo != "" && a.Repo != filepath.Join(a.Home, "dotfiles") {
		prefix += " --repo " + shellQuote(a.Repo)
	}
	return prefix + " " + args + " --apply"
}

// Local tool stderr can contain registry tokens or private paths. Preserve it
// only for a surfaced failure, in a private file, never in a report or JSON.
func (a App) localCause(err error) string {
	var command *commandFailure
	if a.JSON || !errors.As(err, &command) || strings.TrimSpace(command.stderr) == "" {
		return err.Error()
	}
	f, e := os.CreateTemp("", "dotbackup-diagnostic-*.log")
	if e != nil {
		return err.Error() + "; could not save private stderr"
	}
	name := f.Name()
	_, writeErr := io.WriteString(f, command.stderr)
	closeErr := f.Close()
	if writeErr != nil || closeErr != nil {
		_ = os.Remove(name)
		return err.Error() + "; could not save private stderr"
	}
	return err.Error() + "; tool stderr (private): " + name
}

func elapsedLabel(d time.Duration) string {
	seconds := int64(d / time.Second)
	if seconds < 60 {
		return fmt.Sprintf("%dsec", seconds)
	}
	return fmt.Sprintf("%dmin %dsec", seconds/60, seconds%60)
}
