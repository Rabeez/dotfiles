package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"

	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

var digestPattern = regexp.MustCompile(`^[0-9a-f]{40}$`)
var bundlePattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9.-]*$`)
var signatureDigest = regexp.MustCompile(`(?m)^CDHash=([0-9a-f]{40})$`)
var distributionIssue = regexp.MustCompile(`(?m)^([^\n \t][^\n]*)\n[ \t]+(?:File|Severity):`)

type quarantineEntry [3]string

func scanApps(home string, check func(path, relative string) error) error {
	for _, root := range []string{"/Applications", filepath.Join(home, "Applications")} {
		if !regularDir(root) {
			continue
		}
		if e := filepath.WalkDir(root, func(path string, d fs.DirEntry, e error) error {
			if e != nil {
				return e
			}
			if path == root || !d.IsDir() || !strings.HasSuffix(path, ".app") {
				return nil
			}
			relative, e := filepath.Rel(root, path)
			if e != nil {
				return e
			}
			if e := check(path, relative); e != nil {
				return e
			}
			return fs.SkipDir
		}); e != nil {
			return e
		}
	}
	return nil
}
func assessment(ctx context.Context, tool string, args ...string) (string, int) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var b limitedOutput
	b.limit = 1 << 20
	cmd := exec.CommandContext(ctx, tool, args...)
	cmd.Stdout = &b
	cmd.Stderr = &b
	e := cmd.Run()
	if e == nil {
		return b.buffer.String(), 0
	}
	var exit *exec.ExitError
	if errors.As(e, &exit) && ctx.Err() == nil {
		return b.buffer.String(), exit.ExitCode()
	}
	return "", -1
}
func assessApp(ctx context.Context, appPath, relative string) (quarantineEntry, bool) {
	none := quarantineEntry{}
	contents := filepath.Join(appPath, "Contents")
	for _, p := range []string{"_MASReceipt/receipt", "_StoreReceipt/receipt"} {
		if _, e := os.Stat(filepath.Join(contents, p)); e == nil || !errors.Is(e, fs.ErrNotExist) {
			return none, false
		}
	}
	raw, status := assessment(ctx, "/usr/sbin/spctl", "--assess", "--type", "execute", "-vv", appPath)
	if status <= 0 {
		return none, false
	}
	rejected, unnotarized := false, false
	for _, line := range strings.Split(raw, "\n") {
		if strings.HasSuffix(line, ": rejected") {
			rejected = true
		}
		if strings.HasPrefix(line, "source=") {
			switch line {
			case "source=Unnotarized Developer ID":
				unnotarized = true
			case "source=no usable signature":
			default:
				return none, false
			}
		}
	}
	if !rejected {
		return none, false
	}
	raw, status = assessment(ctx, "/usr/bin/codesign", "-dv", "--verbose=4", appPath)
	digest := signatureDigest.FindStringSubmatch(raw)
	if status != 0 || len(digest) != 2 || !(unnotarized || slices.Contains(strings.Split(raw, "\n"), "Signature=adhoc")) {
		return none, false
	}
	if _, status = assessment(ctx, "/usr/bin/codesign", "--verify", "--deep", "--strict", appPath); status != 0 {
		return none, false
	}
	raw, status = assessment(ctx, "/usr/bin/syspolicy_check", "distribution", appPath)
	if status <= 0 {
		return none, false
	}
	ticket := false
	for _, issue := range distributionIssue.FindAllStringSubmatch(raw, -1) {
		switch issue[1] {
		case "Notary Ticket Missing":
			ticket = true
		case "Adhoc Signed App":
		default:
			return none, false
		}
	}
	if !ticket {
		return none, false
	}
	info, e := safefile.ReadBounded(filepath.Join(contents, "Info.plist"), 1<<20)
	if e != nil {
		return none, false
	}
	p, e := decodePlist(info)
	if e != nil {
		return none, false
	}
	id, ok := p["CFBundleIdentifier"].(string)
	if !ok || !bundlePattern.MatchString(id) {
		return none, false
	}
	return quarantineEntry{relative, id, digest[1]}, true
}
func parseQuarantine(raw []byte) (map[string][]quarantineEntry, error) {
	var rows [][]string
	if e := json.Unmarshal(raw, &rows); e != nil || rows == nil {
		return nil, errors.New("invalid Gatekeeper inventory")
	}
	out := map[string][]quarantineEntry{}
	for _, row := range rows {
		if len(row) != 3 || !filepath.IsLocal(row[0]) || row[0] != filepath.Clean(row[0]) || !strings.HasSuffix(row[0], ".app") || !registry.SafeText(row[0]) || !bundlePattern.MatchString(row[1]) || !digestPattern.MatchString(row[2]) {
			return nil, errors.New("invalid Gatekeeper record")
		}
		out[row[0]] = append(out[row[0]], quarantineEntry(row))
	}
	return out, nil
}
func (a App) captureQuarantine(ctx context.Context, dir string, r *report) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	for _, tool := range []string{"/usr/sbin/spctl", "/usr/bin/codesign", "/usr/bin/syspolicy_check"} {
		if _, e := exec.LookPath(tool); e != nil {
			return errors.New("Gatekeeper assessment tool unavailable; prior inventory retained")
		}
	}
	rows := []quarantineEntry{}
	candidates, e := a.quarantineCandidates(ctx, nil)
	if e != nil {
		return e
	}
	if e := a.counted(r, "Assessing installed apps with Gatekeeper", len(candidates), func(_ App, next func(string)) error {
		for _, app := range candidates {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			next(app.rel)
			if entry, ok := assessApp(ctx, app.path, app.rel); ok && !slices.Contains(rows, entry) {
				rows = append(rows, entry)
			}
		}
		return ctx.Err()
	}); e != nil {
		return e
	}

	path := filepath.Join(dir, "app-quarantine.json")
	raw, e := json.MarshalIndent(rows, "", "  ")
	if e != nil {
		return e
	}
	if e := safefile.ReplaceRegular(path, append(raw, '\n')); e != nil {
		return e
	}
	a.record(r, "Gatekeeper audit", "saved", "No applications changed", path)
	return nil
}
func (a App) restoreQuarantine(ctx context.Context, dir string, r *report) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	raw, e := safefile.ReadBounded(filepath.Join(dir, "app-quarantine.json"), 2<<20)
	if errors.Is(e, fs.ErrNotExist) {
		return nil
	}
	if e != nil {
		return e
	}
	allowed, e := parseQuarantine(raw)
	if e != nil || len(allowed) == 0 {
		return e
	}
	seen := map[string]bool{}
	candidates, e := a.quarantineCandidates(ctx, allowed)
	if e != nil {
		return e
	}
	if e := a.counted(r, "Verifying saved Gatekeeper exceptions", len(candidates), func(a App, next func(string)) error {
		for _, app := range candidates {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			path, rel := app.path, app.rel
			next(rel)
			seen[rel] = true
			row, ok := assessApp(ctx, path, rel)
			if !ok || !slices.Contains(allowed[rel], row) {
				a.record(r, rel, "manual", "Quarantine unchanged: installed build or assessment did not match", "")
				continue
			}
			if _, e := commandOutput(ctx, "/usr/bin/xattr", nil, 1<<20, "-drs", "com.apple.quarantine", path); e != nil {
				return fmt.Errorf("could not apply matched Gatekeeper exception: %s", a.localCause(e))
			}
			a.record(r, rel, "complete", "Applied only to the recorded signed build", "")
		}
		return ctx.Err()
	}); e != nil {
		return e
	}

	var missing []string
	for name := range allowed {
		if !seen[name] {
			missing = append(missing, name)
		}
	}
	slices.Sort(missing)
	for _, name := range missing {
		a.record(r, name, "manual", "Not installed; rerun hooks after installing manually", "")
	}
	return nil
}

type appCandidate struct{ path, rel string }

func (a App) quarantineCandidates(ctx context.Context, filter map[string][]quarantineEntry) ([]appCandidate, error) {
	var candidates []appCandidate
	err := a.progress(ctx, "Finding installed apps for the Gatekeeper audit", func() error {
		return scanApps(a.Home, func(path, rel string) error {
			if filter == nil || len(filter[rel]) > 0 {
				candidates = append(candidates, appCandidate{path, rel})
			}
			return ctx.Err()
		})
	})
	return candidates, err
}
