package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"

	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

const thirdPartyRoot = "Programming/ThirdParty"
const thirdPartyManifest = "thirdparty-builds.json"

var buildPath = regexp.MustCompile(`^[a-zA-Z0-9_.+-]+(/[a-zA-Z0-9_.+-]+)*$`)
var githubRemote = regexp.MustCompile(`^(?:https://github\.com/|git@github\.com:)([a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+?)(?:\.git)?$`)

func publicOrigin(raw string) string {
	m := githubRemote.FindStringSubmatch(strings.TrimSpace(raw))
	if m == nil || !filepath.IsLocal(m[1]) || strings.HasPrefix(filepath.Base(m[1]), ".") {
		return ""
	}
	return "https://github.com/" + m[1] + ".git"
}

type localBuilds struct {
	Version int          `json:"version"`
	Tools   []localBuild `json:"tools"`
}
type localBuild struct {
	ID         string          `json:"id"`
	Clone      string          `json:"clone"`
	SourceRoot string          `json:"source_root,omitempty"`
	Branch     string          `json:"branch,omitempty"`
	Companion  string          `json:"companion,omitempty"`
	Origin     string          `json:"origin"`
	Recipe     string          `json:"recipe"`
	Prefix     string          `json:"prefix"`
	Binary     string          `json:"binary"`
	Activation buildActivation `json:"activation"`
}
type buildActivation struct {
	Kind     string `json:"kind"`
	Path     string `json:"path"`
	Config   string `json:"config,omitempty"`
	Fallback string `json:"fallback,omitempty"`
}

func (b localBuild) sourcePath() string {
	root := thirdPartyRoot
	if b.SourceRoot != "" {
		root = b.SourceRoot
	}
	return filepath.Join(root, b.Clone)
}

func (b localBuild) companionBuild() localBuild {
	b.Binary = b.Companion
	b.Activation.Path = filepath.Join(filepath.Dir(b.Activation.Path), filepath.Base(b.Companion))
	return b
}

func (b localBuild) upstreamBranch() string {
	if b.Branch != "" {
		return b.Branch
	}
	return "master"
}

func safeBuildPath(s string) bool {
	return buildPath.MatchString(s) && filepath.IsLocal(s) && filepath.Clean(s) == s
}

func loadLocalBuilds(path string) (localBuilds, error) {
	var data localBuilds
	raw, err := safefile.ReadBounded(path, 128<<10)
	if err != nil {
		return data, err
	}
	if registry.DecodeStrictJSON(raw, &data) != nil || data.Version != 1 || data.Tools == nil {
		return data, errors.New("invalid ThirdParty build manifest")
	}
	seen := map[string]bool{}
	for _, b := range data.Tools {
		act := b.Activation
		for _, p := range []string{b.ID, b.Clone, b.Prefix, b.Binary, act.Path} {
			if !safeBuildPath(p) {
				return data, errors.New("invalid ThirdParty tool path")
			}
		}
		for _, key := range []string{"id:" + b.ID, "src:" + b.sourcePath(), "prefix:" + b.Prefix, "activation:" + act.Kind + ":" + act.Path} {
			if seen[key] {
				return data, errors.New("duplicate ThirdParty tool or location")
			}
			seen[key] = true
		}
		if publicOrigin(b.Origin) != b.Origin || b.Origin == "" || !strings.HasPrefix(b.Prefix, ".local/opt/") || !strings.HasPrefix(b.Binary, "bin/") {
			return data, errors.New("invalid ThirdParty origin or install prefix")
		}
		if b.Recipe != "yazi-cargo" && (b.SourceRoot != "" || b.Branch != "" || b.Companion != "") {
			return data, errors.New("unexpected local build source override")
		}
		switch b.Recipe {
		case "neovim-make":
			if !strings.EqualFold(b.Origin, "https://github.com/neovim/neovim.git") || b.Binary != "bin/nvim" {
				return data, errors.New("Neovim recipe requires its upstream origin and executable")
			}
		case "yazi-cargo":
			if b.Origin != "https://github.com/sxyazi/yazi.git" || b.Branch != "main" || b.SourceRoot != "Programming/Probe" || b.Binary != "bin/yazi" || b.Companion != "bin/ya" || b.Activation.Kind != "symlink" || b.Activation.Path != ".local/bin/yazi" || b.Prefix != ".local/opt/yazi" {
				return data, errors.New("invalid Yazi source, binary pair or activation")
			}
			if seen["activation:symlink:.local/bin/ya"] {
				return data, errors.New("duplicate ya command activation")
			}
			seen["activation:symlink:.local/bin/ya"] = true
		case "make": // Standard make and make install with PREFIX.
		default:
			return data, errors.New("unregistered ThirdParty build recipe")
		}
		if act.Fallback != "" && (act.Kind != "zsh-path" || !safeBuildPath(act.Fallback) || act.Path != filepath.Join(b.Prefix, b.Binary)) {
			return data, errors.New("invalid Zsh fallback executable")
		}
		switch act.Kind {
		case "zsh-path", "zsh-alias":
			if !safeBuildPath(act.Config) || !strings.HasPrefix(act.Config, ".config/zsh/") || filepath.Ext(act.Config) != ".zsh" {
				return data, errors.New("invalid tracked Zsh activation")
			}
		case "symlink":
			if !strings.HasPrefix(act.Path, ".local/bin/") || act.Config != "" {
				return data, errors.New("invalid ThirdParty symlink destination")
			}
		default:
			return data, errors.New("unregistered ThirdParty activation mechanism")
		}
	}
	return data, nil
}

func buildJobs(total int) int { return max(1, total-2) }

func localGit(ctx context.Context, dir string, args ...string) (string, error) {
	args = append([]string{"-C", dir, "-c", "core.hooksPath=/dev/null"}, args...)
	out, err := commandOutput(ctx, "git", nil, 256<<10, args...)
	return strings.TrimSpace(string(out)), err
}

func executable(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular() && st.Mode().Perm()&0111 != 0
}

func (b localBuild) verifyActivation(a App, clone, installed string, apply bool) error {
	act := b.Activation
	if act.Kind == "symlink" {
		path, err := plainSettingsPath(a.Home, filepath.Dir(act.Path))
		if err != nil {
			return err
		}
		link := filepath.Join(path, filepath.Base(act.Path))
		cur, err := os.Readlink(link)
		if err == nil {
			if !filepath.IsAbs(cur) {
				cur = filepath.Join(path, cur)
			}
			if filepath.Clean(cur) == installed {
				return nil
			}
			return errors.New("existing command symlink points elsewhere")
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return errors.New("refusing to overwrite existing command")
		}
		if !apply {
			return nil
		}
		if err := os.MkdirAll(path, 0755); err != nil {
			return err
		}
		return os.Symlink(installed, link)
	}
	path, err := plainSettingsPath(a.Repo, act.Config)
	if err != nil {
		return err
	}
	raw, err := safefile.ReadBounded(path, 128<<10)
	if err != nil {
		return err
	}
	rel := filepath.ToSlash(filepath.Join(thirdPartyRoot, b.Clone, act.Path))
	if act.Path == filepath.Join(b.Prefix, b.Binary) {
		rel = filepath.ToSlash(act.Path)
	}
	expected := `export PATH="$HOME/` + filepath.ToSlash(filepath.Dir(rel)) + `:$PATH"`
	if act.Kind == "zsh-alias" {
		expected = `alias ` + filepath.Base(act.Path) + `='$HOME/` + rel + `'`
	}
	hasLine := func(want string) bool {
		for _, line := range strings.Split(string(raw), "\n") {
			if strings.TrimSpace(line) == want {
				return true
			}
		}
		return false
	}
	if !hasLine(expected) {
		return errors.New("tracked Zsh activation no longer matches the recipe")
	}
	if act.Fallback != "" {
		fallback := filepath.ToSlash(filepath.Join(thirdPartyRoot, b.Clone, act.Fallback))
		if !hasLine(`export PATH="$HOME/` + filepath.ToSlash(filepath.Dir(fallback)) + `:$PATH"`) {
			return errors.New("tracked Zsh fallback no longer matches the recipe")
		}
		if apply && !executable(filepath.Join(a.Home, fallback)) {
			return errors.New("Zsh fallback executable is missing")
		}
	}
	if apply && !executable(filepath.Join(a.Home, rel)) {
		return errors.New("executable for tracked Zsh activation is missing")
	}

	return nil
}

func (a App) thirdParty(ctx context.Context, op string, plan localBuilds, path string, debug bool, r *report) error {
	label := "ThirdParty build backup"
	if op == "restore" {
		label = "ThirdParty build restore"
	}
	a.section(label)
	root, err := plainSettingsPath(a.Home, thirdPartyRoot)
	if err != nil {
		return err
	}
	if op == "backup" {
		return a.captureThirdParty(ctx, root, path, plan, debug, r)
	}
	jobs := buildJobs(runtime.NumCPU())
	if total, e := commandOutput(ctx, "/usr/sbin/sysctl", nil, 256, "-n", "hw.logicalcpu"); e == nil {
		if n, e := strconv.Atoi(strings.TrimSpace(string(total))); e == nil && n > 0 {
			jobs = buildJobs(n)
		}
	}
	var failed int
	for _, b := range plan.Tools {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := a.restoreLocalBuild(ctx, b, jobs, r); err != nil {
			failed++
			a.record(r, b.ID, "failed", err.Error(), filepath.Join(a.Home, b.sourcePath()))
		}
	}
	if failed > 0 {
		return fmt.Errorf("%d ThirdParty build(s) did not restore", failed)
	}
	return nil
}

func (a App) captureThirdParty(ctx context.Context, root, path string, plan localBuilds, debug bool, r *report) error {
	owned := map[string]bool{}
	var omitted []string
	var verified []localBuild
	err := a.progress(ctx, "Checking installed ThirdParty build sources and activation", func() error {
		for _, b := range plan.Tools {
			clone, err := plainSettingsPath(a.Home, b.sourcePath())
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if err != nil {
				if _, e := os.Lstat(root); errors.Is(e, fs.ErrNotExist) {
					continue
				}
				return err
			}
			owned[clone] = true
			if _, err := os.Lstat(clone); errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if !regularDir(filepath.Join(clone, ".git")) {
				return fmt.Errorf("%s is not a standalone Git checkout", b.ID)
			}
			raw, err := localGit(ctx, clone, "config", "--local", "--get-all", "remote.origin.url")
			if err != nil || !strings.EqualFold(publicOrigin(raw), b.Origin) {
				return fmt.Errorf("%s origin does not match its reviewed public source; manifest retained", b.ID)
			}
			if err := b.verifyActivation(a, clone, filepath.Join(a.Home, b.Prefix, b.Binary), false); err != nil {
				return fmt.Errorf("%s: %w", b.ID, err)
			}
			if b.Companion != "" {
				second := b.companionBuild()
				if err := second.verifyActivation(a, clone, filepath.Join(a.Home, b.Prefix, second.Binary), false); err != nil {
					return fmt.Errorf("%s companion: %w", b.ID, err)
				}
			}
			verified = append(verified, b)
		}
		if _, err := os.Lstat(root); errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		return filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if p == root || !d.IsDir() {
				return nil
			}
			if owned[p] || strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			rel, _ := filepath.Rel(root, p)
			if _, err := os.Lstat(filepath.Join(p, ".git")); err == nil {
				if onCommandPath(p, a.Home) || executableDir(filepath.Join(p, "build/bin")) || executableDir(filepath.Join(p, "target/release")) {
					return fmt.Errorf("unregistered checkout %q has build output; add a reviewed install recipe before capture", rel)
				}
				if debug {
					omitted = append(omitted, rel)
				}
				return filepath.SkipDir
			}
			// Look for grouped reference checkouts without traversing extracted archives deeply.
			if strings.Count(rel, string(filepath.Separator)) >= 1 {
				return filepath.SkipDir
			}
			return nil
		})
	})
	if err != nil {
		return err
	}
	for _, b := range verified {
		a.record(r, b.ID, "verified", "Local origin matches reviewed source ("+b.upstreamBranch()+"); "+b.Activation.Kind+" activation recorded", filepath.Join(a.Home, b.sourcePath()))
	}
	for _, rel := range omitted {
		a.record(r, "ThirdParty checkout", "debug", fmt.Sprintf("Omitted reference checkout %q; no registered local build", rel), "")
	}
	data, err := json.MarshalIndent(plan, "", "  ")
	if err != nil {
		return err
	}
	if err := safefile.ReplaceRegular(path, append(data, '\n')); err != nil {
		return err
	}
	a.record(r, "ThirdParty build manifest", "saved", "Reviewed Git origins, install paths and command activation; no source files copied", path)
	return nil
}

// Look for exported commands without running any shell aliases or repository code.
func onCommandPath(checkout, home string) bool {
	for _, dir := range append(filepath.SplitList(os.Getenv("PATH")), filepath.Join(home, ".local/bin")) {
		if !filepath.IsAbs(dir) {
			continue
		}
		resolved, err := filepath.EvalSymlinks(dir)
		if err != nil {
			continue
		}
		if withinCheckout(checkout, resolved) && executableDir(resolved) {
			return true
		}
		files, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for _, f := range files {
			if f.Type()&os.ModeSymlink == 0 {
				continue
			}
			path, err := filepath.EvalSymlinks(filepath.Join(dir, f.Name()))
			if err == nil && withinCheckout(checkout, path) && executable(path) {
				return true
			}
		}
	}
	return false
}

func withinCheckout(checkout, path string) bool {
	rel, err := filepath.Rel(checkout, path)
	return err == nil && filepath.IsLocal(rel)
}

func executableDir(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if executable(filepath.Join(dir, e.Name())) {
			return true
		}
	}
	return false
}

func (a App) restoreLocalBuild(ctx context.Context, b localBuild, jobs int, r *report) error {
	branch := b.upstreamBranch()
	rel := b.sourcePath()
	clone, err := plainSettingsPath(a.Home, rel)
	if err != nil {
		return err
	}
	prefix, err := plainSettingsPath(a.Home, b.Prefix)
	if err != nil {
		return err
	}
	installed, err := plainSettingsPath(a.Home, filepath.Join(b.Prefix, b.Binary))
	if err != nil {
		return err
	}
	if err := b.verifyActivation(a, clone, installed, false); err != nil {
		return err
	}
	var companion localBuild
	if b.Companion != "" {
		companion = b.companionBuild()
		if _, err := plainSettingsPath(a.Home, filepath.Join(b.Prefix, b.Companion)); err != nil {
			return err
		}
		if err := companion.verifyActivation(a, clone, filepath.Join(prefix, b.Companion), false); err != nil {
			return err
		}
	}

	deps := []string{"git", "make"}
	if b.Recipe == "neovim-make" {
		deps = append(deps, "cmake", "ninja", "curl", "gettext")
	}
	for _, dep := range deps {
		if _, err := exec.LookPath(dep); err != nil {
			return fmt.Errorf("missing %s; restore Homebrew tools first", dep)
		}
	}
	log, err := a.localBuildLog(b.ID)
	if err != nil {
		return err
	}
	defer log.Close()
	a.record(r, b.ID+" build log", "saved", "Private command output", log.Name())
	run := func(dir, bin string, args ...string) error {
		cmd := exec.CommandContext(ctx, bin, args...)
		cmd.Dir, cmd.Stdout, cmd.Stderr = dir, log, log
		if bin == "git" {
			cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
		}
		if bin == "make" {
			cmd.Env = append(os.Environ(), "CMAKE_BUILD_PARALLEL_LEVEL="+strconv.Itoa(jobs))
		}
		fmt.Fprintf(log, "\n--- %s %q ---\n", bin, args)
		return cmd.Run()
	}
	if err := a.progress(ctx, "Preparing "+b.ID+" from upstream "+branch, func() error {
		if _, err := os.Lstat(clone); errors.Is(err, fs.ErrNotExist) {
			parent := filepath.Dir(clone)
			if err := os.MkdirAll(parent, 0755); err != nil {
				return err
			}
			holding, err := os.MkdirTemp(parent, ".dotbackup-clone-")
			if err != nil {
				return err
			}
			defer os.RemoveAll(holding)
			staged := filepath.Join(holding, "checkout")
			if err := run(holding, "git", "-c", "core.hooksPath=/dev/null", "clone", "--branch", branch, "--single-branch", "--", b.Origin, staged); err != nil {
				return fmt.Errorf("clone of upstream %s failed; see build log", branch)
			}
			if _, err := os.Lstat(clone); !errors.Is(err, fs.ErrNotExist) {
				return errors.New("checkout path appeared during clone")
			}
			return os.Rename(staged, clone)
		} else if err != nil {
			return err
		}
		if !regularDir(filepath.Join(clone, ".git")) {
			return errors.New("existing path is not a standalone Git checkout")
		}
		origin, err := localGit(ctx, clone, "config", "--local", "--get-all", "remote.origin.url")
		if err != nil || !strings.EqualFold(publicOrigin(origin), b.Origin) {
			return errors.New("existing checkout origin differs; left intact")
		}
		state, err := localGit(ctx, clone, "status", "--porcelain", "--untracked-files=normal")
		if err != nil || state != "" {
			return errors.New("existing checkout is dirty or unreadable; left intact")
		}
		if err := run(clone, "git", "-c", "core.hooksPath=/dev/null", "fetch", "--no-tags", b.Origin, "refs/heads/"+branch); err != nil {
			return errors.New("fetch of upstream master failed; see build log")
		}
		if _, err := localGit(ctx, clone, "show-ref", "--verify", "refs/heads/"+branch); err != nil {
			if err := run(clone, "git", "-c", "core.hooksPath=/dev/null", "switch", "-c", branch, "FETCH_HEAD"); err != nil {
				return fmt.Errorf("cannot create local %s; see build log", branch)
			}
		} else {
			if _, err := localGit(ctx, clone, "merge-base", "--is-ancestor", "refs/heads/"+branch, "FETCH_HEAD"); err != nil {
				return fmt.Errorf("local %s includes commits not on upstream; left intact", branch)
			}
			if err := run(clone, "git", "-c", "core.hooksPath=/dev/null", "switch", branch); err != nil {
				return fmt.Errorf("cannot switch to clean local %s; see build log", branch)
			}
			if err := run(clone, "git", "-c", "core.hooksPath=/dev/null", "merge", "--ff-only", "FETCH_HEAD"); err != nil {
				return fmt.Errorf("cannot fast-forward %s; see build log", branch)
			}
		}
		head, e := localGit(ctx, clone, "rev-parse", "HEAD")
		want, e2 := localGit(ctx, clone, "rev-parse", "FETCH_HEAD")
		if e != nil || e2 != nil || head != want {
			return errors.New("upstream revision verification failed")
		}
		return nil
	}); err != nil {
		return err
	}
	if err := a.progress(ctx, fmt.Sprintf("Building and installing %s (-j%d)", b.ID, jobs), func() error {
		if b.Recipe == "yazi-cargo" {
			if err := a.prepareToolchain(ctx, "cargo", false); err != nil {
				return fmt.Errorf("Rust stable is not ready: %w", err)
			}
			buildDir, err := plainSettingsPath(clone, "target")
			if err != nil {
				return err
			}
			if err := run(clone, "rustup", "run", "stable", "cargo", "build", "--release", "--locked", "--jobs", strconv.Itoa(jobs), "--target-dir", buildDir, "--package", "yazi-fm", "--package", "yazi-cli"); err != nil {
				return errors.New("Yazi release build failed; see build log")
			}
			for _, tool := range []localBuild{b, companion} {
				src, err := plainSettingsPath(buildDir, filepath.Join("release", filepath.Base(tool.Binary)))
				if err != nil {
					return err
				}
				if !executable(src) {
					return fmt.Errorf("Yazi build did not produce %s", tool.Binary)
				}
				if err := run(clone, src, "--version"); err != nil {
					return fmt.Errorf("%s did not run; see build log", tool.Binary)
				}
			}
			for _, tool := range []localBuild{b, companion} {
				dst := filepath.Join(prefix, tool.Binary)
				if err := installBuiltExecutable(filepath.Join(buildDir, "release", filepath.Base(tool.Binary)), dst); err != nil {
					return err
				}
				if err := run(clone, dst, "--version"); err != nil {
					return fmt.Errorf("installed %s did not run; see build log", tool.Binary)
				}
				if err := tool.verifyActivation(a, clone, dst, true); err != nil {
					return err
				}
			}
			return nil
		}
		args := []string{fmt.Sprintf("-j%d", jobs), "PREFIX=" + prefix}
		if b.Recipe == "neovim-make" {
			for _, dir := range []string{"build", ".deps"} {
				if _, err := plainSettingsPath(clone, dir); err != nil {
					return errors.New("refusing redirected Neovim build paths")
				}
			}
			args = []string{fmt.Sprintf("-j%d", jobs), "CMAKE_BUILD_TYPE=Release", "CMAKE_EXTRA_FLAGS=-DCMAKE_INSTALL_PREFIX=" + prefix}
		}
		if err := run(clone, "make", args...); err != nil {
			return errors.New("build failed; see build log")
		}
		installBin, installArgs := "make", append(args, "install")
		if b.Recipe == "neovim-make" {
			installBin, installArgs = "cmake", []string{"--install", "build", "--prefix", prefix}
		}
		if err := run(clone, installBin, installArgs...); err != nil {
			return errors.New("install failed; see build log")
		}
		if !executable(installed) {
			return errors.New("expected installed executable is missing")
		}
		if b.Recipe == "neovim-make" {
			if err := run(clone, installed, "--version"); err != nil {
				return errors.New("installed Neovim did not run; see build log")
			}
		}
		return b.verifyActivation(a, clone, installed, true)
	}); err != nil {
		return err
	}
	a.record(r, b.ID, "verified", "Installed from upstream "+branch+"; checked executable and "+b.Activation.Kind+" activation", installed)
	return nil
}

// Copy to a staged file so an interrupted install never leaves a partial executable.
func installBuiltExecutable(src, dst string) error {
	if st, err := os.Lstat(dst); err == nil && !st.Mode().IsRegular() || err != nil && !errors.Is(err, fs.ErrNotExist) {
		return errors.New("refusing to replace redirected executable")
	}
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	dir := filepath.Dir(dst)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	temp, err := os.CreateTemp(dir, ".dotbackup-bin-")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	defer temp.Close()
	if _, err := io.Copy(temp, f); err != nil {
		return err
	}
	if err := temp.Chmod(0755); err != nil {
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	return os.Rename(temp.Name(), dst)
}

func (a App) localBuildLog(id string) (*os.File, error) {
	path, err := plainSettingsPath(a.Home, ".local/state/dotbackup/thirdparty")
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(path, 0700); err != nil {
		return nil, err
	}
	return os.CreateTemp(path, filepath.Base(id)+"-*.log")
}
