package recovery

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"

	"dotbackup/internal/registry"
)

// Keep raw subprocess output out of errors and reports. Some clients print
// credentials and server response bodies on failure.
type limitedOutput struct {
	buffer bytes.Buffer
	limit  int
}

func (b *limitedOutput) Write(p []byte) (int, error) {
	n := len(p)
	if b.buffer.Len()+n > b.limit {
		return 0, errors.New("subprocess output exceeds limit")
	}
	_, err := b.buffer.Write(p)
	return n, err
}

type commandFailure struct {
	summary string
	stderr  string
}

func (e *commandFailure) Error() string { return e.summary }

func commandOutput(ctx context.Context, bin string, env []string, limit int, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Env = env
	out, diagnostic := &limitedOutput{limit: limit}, &limitedOutput{limit: 64 << 10}
	cmd.Stdout = out
	cmd.Stderr = diagnostic
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		stderr := diagnostic.buffer.String()
		hint := strings.ToLower(stderr)
		reason := ""
		switch {
		case errors.Is(err, os.ErrPermission):
			reason = "execution denied"
		case errors.Is(err, exec.ErrNotFound):
			reason = "executable not found on PATH"
		case strings.Contains(hint, "subprocess output exceeds limit") || err.Error() == "subprocess output exceeds limit":
			reason = "output exceeded the capture limit"
		case strings.Contains(hint, "x509") || strings.Contains(hint, "certificate"):
			reason = "TLS certificate validation failed"
		case strings.Contains(hint, "401") || strings.Contains(hint, "unauthorized"):
			reason = "authentication failed"
		case strings.Contains(hint, "403") || strings.Contains(hint, "access denied"):
			reason = "access denied"
		case strings.Contains(hint, "timeout") || strings.Contains(hint, "no such host") || strings.Contains(hint, "connection refused"):
			reason = "configured service unreachable"
		}
		if filepath.Base(bin) == "brew" && strings.Contains(stderr, "Calling the `--describe` switch is disabled!") {
			reason = "Homebrew rejected the removed --describe option"
		}
		summary := filepath.Base(bin) + ": " + "could not start or capture output"
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			summary = fmt.Sprintf("%s exited with status %d", filepath.Base(bin), exit.ExitCode())
		}
		if reason != "" {
			summary += ": " + reason
		}
		return nil, &commandFailure{summary, stderr}

	}
	return out.buffer.Bytes(), nil
}

type rclone struct {
	tool, config string
	env, flags   []string
}

func (r rclone) run(ctx context.Context, args ...string) ([]byte, error) {
	extra := []string{"--config", r.config, "--log-level", "ERROR", "--stats=0"}
	return commandOutput(ctx, r.tool, r.env, 1<<20, append(append(args, extra...), r.flags...)...)
}
func rcloneEnv(config bool) []string {
	var env []string
	for _, pair := range os.Environ() {
		name, _, _ := strings.Cut(pair, "=")
		name = strings.ToUpper(name)
		switch {
		case name == "RCLONE_CONFIG" || name == "RCLONE_CONFIG_PASS":
			if config {
				env = append(env, pair)
			}
		case strings.HasPrefix(name, "RCLONE_") || strings.HasPrefix(name, "B2_"): // no endpoint or credential overrides
		default:
			env = append(env, pair)
		}
	}
	return env
}
func makeRclone(ctx context.Context, t registry.Target) (rclone, func(), error) {
	var r rclone
	tool, err := exec.LookPath("rclone")
	if err != nil {
		return r, nil, errors.New("rclone is unavailable")
	}
	// The config command is local. Extract one native B2 stanza, never copy
	// another remote or forward endpoint/transport settings to the transfer.
	raw, err := commandOutput(ctx, tool, rcloneEnv(true), 1<<20, "config", "dump")
	if err != nil {
		return r, nil, fmt.Errorf("read rclone configuration: %w", err)
	}
	var configs map[string]map[string]string
	if err := json.Unmarshal(raw, &configs); err != nil {
		return r, nil, errors.New("invalid rclone configuration")
	}
	c := configs["backblaze-main"]
	if c["type"] != "b2" || c["endpoint"] != "" || !credentialField(c["account"]) || !credentialField(c["key"]) {
		return r, nil, errors.New("configure a native backblaze-main B2 remote with the default endpoint and its own application key")
	}
	dir, err := os.MkdirTemp("", "dotbackup-rclone-")
	if err != nil {
		return r, nil, errors.New("cannot stage private rclone configuration")
	}
	cleanup := func() { _ = os.RemoveAll(dir) }
	r = rclone{tool: tool, config: filepath.Join(dir, "rclone.conf"), env: rcloneEnv(false), flags: []string{"--fast-list", "--skip-links"}}
	if err := os.WriteFile(r.config, []byte("[backblaze-main]\ntype = b2\naccount = "+c["account"]+"\nkey = "+c["key"]+"\n"), 0600); err != nil {
		cleanup()
		return r, nil, errors.New("cannot stage private rclone configuration")
	}
	for _, exclude := range t.Exclusions {
		r.flags = append(r.flags, "--exclude", exclude)
	}
	return r, cleanup, nil
}
func credentialField(s string) bool {
	return s != "" && len(s) <= 1024 && strings.IndexFunc(s, func(r rune) bool {
		return !(r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r == '_' || r == '-' || r == '=')
	}) < 0
}

type inventory struct{ Count, Bytes, Sizeless *int64 }

func (r rclone) size(ctx context.Context, path string) (int64, int64, error) {
	raw, err := r.run(ctx, "size", path, "--json")
	if err != nil {
		return 0, 0, err
	}
	var s inventory
	if json.Unmarshal(raw, &s) != nil || s.Count == nil || s.Bytes == nil || s.Sizeless == nil || *s.Count < 0 || *s.Bytes < 0 || *s.Sizeless != 0 {
		return 0, 0, errors.New("could not verify inventory count and size")
	}
	return *s.Count, *s.Bytes, nil
}
func freeBytes(dir string) (uint64, error) {
	var s unix.Statfs_t
	if err := unix.Statfs(dir, &s); err != nil {
		return 0, errors.New("cannot verify free disk space")
	}
	return uint64(s.Bavail) * uint64(s.Bsize), nil
}
func regularDir(p string) bool { s, e := os.Lstat(p); return e == nil && s.IsDir() }

func (a App) programming(ctx context.Context, op string, t registry.Target, apply bool, report *report) error {
	dest, err := registry.ProgrammingDestination(a.Repo)
	if err != nil {
		return err
	}
	var r rclone
	var cleanup func()
	if err := a.progress(ctx, "Preparing scoped rclone configuration", func() error {
		var err error
		r, cleanup, err = makeRclone(ctx, t)
		return err
	}); err != nil {
		return err
	}
	defer cleanup()
	src := filepath.Join(a.Home, "Programming")
	sizePath := dest
	if op == "backup" {
		if !regularDir(src) {
			return errors.New("~/Programming is missing or not a real directory")
		}
		sizePath = src
	}
	var count, size int64
	scan := func() error { count, size, err = r.size(ctx, sizePath); return err }
	if err := a.progress(ctx, "Inventory: "+map[bool]string{true: "local Programming files", false: "latest remote copy"}[op == "backup"], scan); err != nil {
		return fmt.Errorf("read inventory: %w", err)
	}
	a.record(report, "inventory", "inspected", fmt.Sprintf("%d files, %s", count, formatBytes(size)), sizePath)
	recheck := func() error {
		again, err := registry.ProgrammingDestination(a.Repo)
		if err != nil || again != dest {
			return errors.New("Programming destination changed; rerun the preview")
		}
		newCount, newSize, err := r.size(ctx, sizePath)
		if err != nil {
			return err
		}
		if newCount != count || newSize != size {
			return errors.New("Programming inventory changed after confirmation; rerun")
		}
		return nil
	}
	if op == "backup" {
		return a.backupProgramming(ctx, r.run, src, dest, apply, report, recheck, a.confirm)
	}
	return a.restoreProgramming(ctx, r.run, dest, count, size, apply, report, recheck, a.confirm, freeBytes)
}

type programmingRunner func(context.Context, ...string) ([]byte, error)

type programmingComparison struct {
	additions, updates, remoteOnly int
	fingerprint                    [sha256.Size]byte
}

func compareProgramming(ctx context.Context, run programmingRunner, src, dest string) (programmingComparison, error) {
	var counts programmingComparison
	f, err := os.CreateTemp("", "dotbackup-diff-")
	if err != nil {
		return counts, fmt.Errorf("stage private comparison: %w", err)
	}
	path := f.Name()
	defer os.Remove(path)
	if err := f.Close(); err != nil {
		return counts, err
	}
	if _, err := run(ctx, "copy", src, dest, "--checksum", "--dry-run", "--combined", path); err != nil {
		return counts, err
	}
	f, err = os.Open(path)
	if err != nil {
		return counts, err
	}
	defer f.Close()
	// Only counts leave the private report, never names. An empty report is
	// valid; malformed or partial records must not authorize a transfer.
	scan := bufio.NewReader(f)
	for {
		line, err := scan.ReadSlice('\n')
		if err == io.EOF && len(line) == 0 {
			return counts, nil
		}
		if err != nil || len(line) < 4 || line[1] != ' ' {
			return counts, errors.New("invalid or incomplete rclone comparison")
		}
		// rclone may emit paths in a different traversal order. Compare the
		// set of reported changes, not the order. This is not a content pin.
		if line[0] != '=' {
			sum := sha256.Sum256(line)
			for i, v := range sum {
				counts.fingerprint[i] ^= v
			}
		}
		switch line[0] {
		case '+':
			counts.additions++
		case '*':
			counts.updates++
		case '-':
			counts.remoteOnly++
		case '=':
		case '!':
			return counts, errors.New("rclone reported comparison errors")
		default:
			return counts, errors.New("unexpected rclone comparison record")
		}
	}
}

func (a App) backupProgramming(ctx context.Context, run programmingRunner, src, dest string, apply bool, r *report, recheck func() error, confirm func(context.Context, string) error) error {
	var proposed programmingComparison
	if err := a.progress(ctx, "Comparing local files with Backblaze (read-only)", func() error {
		var err error
		proposed, err = compareProgramming(ctx, run, src, dest)
		return err
	}); err != nil {
		return fmt.Errorf("compare remote copy: %w", err)
	}
	a.record(r, "read-only comparison", "proposed", fmt.Sprintf("%d additions, %d updates; remote-only files will be kept", proposed.additions, proposed.updates), dest)
	if !apply {
		return nil
	}
	if err := confirm(ctx, "Upload to "+dest+"? Remote-only files are kept; usage may incur charges."); err != nil {
		return err
	}
	if err := a.progress(ctx, "Rechecking the source, destination, and proposed changes", func() error {
		if !regularDir(src) {
			return errors.New("source directory changed; no upload")
		}
		if err := recheck(); err != nil {
			return err
		}
		updated, err := compareProgramming(ctx, run, src, dest)
		if err != nil {
			return err
		}
		if proposed != updated {
			return errors.New("Programming comparison changed after confirmation; rerun")
		}
		return recheck()
	}); err != nil {
		return fmt.Errorf("recheck before upload: %w", err)
	}
	if err := a.progress(ctx, "Uploading Programming files with checksums", func() error { _, err := run(ctx, "copy", src, dest, "--checksum"); return err }); err != nil {
		return fmt.Errorf("upload may be partial: %w", err)
	}
	if err := a.progress(ctx, "Verifying uploaded Programming files", func() error { _, err := run(ctx, "check", src, dest, "--one-way"); return err }); err != nil {
		return fmt.Errorf("upload not verified: %w", err)
	}
	a.record(r, "remote copy", "verified", "Remote-only files were retained", dest)
	return nil
}

func formatBytes(size int64) string {
	value := float64(size)
	for _, unit := range []string{"B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"} {
		if value < 1024 || unit == "EiB" {
			if unit == "B" {
				return fmt.Sprintf("%d B", size)
			}
			return fmt.Sprintf("%.1f %s", value, unit)
		}
		value /= 1024
	}
	panic("unreachable byte unit")
}

func (a App) restoreProgramming(ctx context.Context, run func(context.Context, ...string) ([]byte, error), dest string, count, size int64, apply bool, report *report, recheck func() error, confirm func(context.Context, string) error, space func(string) (uint64, error)) error {
	if count == 0 {
		return errors.New("latest remote copy contains no files; refusing an empty restore")
	}
	checkSpace := func() error {
		free, err := space(a.Home)
		if err != nil {
			return err
		}
		if uint64(size) > free {
			return errors.New("insufficient disk space for isolated restore")
		}
		return nil
	}
	if err := checkSpace(); err != nil {
		return err
	}
	a.record(report, "isolated restore", "proposed", "Existing ~/Programming will not be modified", filepath.Join(a.Home, "Programming-restore.*/Programming"))
	if !apply {
		return nil
	}
	if err := confirm(ctx, "Download and verify the latest remote copy from "+dest+" in a new directory?"); err != nil {
		return err
	}
	if err := a.progress(ctx, "Rechecking the remote inventory and free disk space", func() error {
		if err := recheck(); err != nil {
			return err
		}
		return checkSpace()
	}); err != nil {
		return fmt.Errorf("recheck before isolated download: %w", err)
	}
	work, err := os.MkdirTemp(a.Home, "Programming-restore.")
	if err != nil {
		return errors.New("restore destination is not writable")
	}
	marker := filepath.Join(work, "INCOMPLETE")
	if err := os.WriteFile(marker, nil, 0600); err != nil {
		_ = os.Remove(work)
		return errors.New("cannot mark isolated restore directory")
	}
	stage := filepath.Join(work, "Programming")
	a.record(report, "isolated staging", "staged", "INCOMPLETE remains until verification succeeds", work)
	if err := a.progress(ctx, "Downloading the latest remote copy", func() error { _, err := run(ctx, "copy", dest, stage, "--checksum", "--immutable"); return err }); err != nil {
		return fmt.Errorf("isolated download failed: %w", err)
	}
	if err := a.progress(ctx, "Verifying by downloading remote contents", func() error { _, err := run(ctx, "check", dest, stage, "--download"); return err }); err != nil {
		return fmt.Errorf("isolated download not verified: %w", err)
	}
	if err := os.Remove(marker); err != nil {
		return errors.New("download verified but incomplete marker remains; inspect staging directory")
	}
	a.record(report, "latest remote copy", "verified", "Inspect staged files before manually copying anything into ~/Programming", stage)
	return nil
}
