package recovery

import (
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestThirdPartyMasterBuildAndCapture(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip(err)
	}
	if _, err := exec.LookPath("make"); err != nil {
		t.Skip(err)
	}
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	mkdir := func(path string) {
		t.Helper()
		if err := os.MkdirAll(path, 0755); err != nil {
			t.Fatal(err)
		}
	}
	put := func(path, data string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	git := func(dir string, args ...string) string {
		t.Helper()
		got, err := localGit(ctx, dir, args...)
		if err != nil {
			t.Fatalf("git %v: %v", args, err)
		}
		return got
	}
	upstream := filepath.Join(home, "upstream")
	mkdir(upstream)
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	t.Setenv("GIT_CONFIG_COUNT", "1")
	t.Setenv("GIT_CONFIG_KEY_0", "url."+upstream+".insteadOf")
	const origin = "https://github.com/example/tools.git"
	t.Setenv("GIT_CONFIG_VALUE_0", origin)
	git(upstream, "init", "-b", "master")
	git(upstream, "config", "user.name", "Fixture")
	git(upstream, "config", "user.email", "fixture@example.test")
	put(filepath.Join(upstream, "Makefile"), `.PHONY: all install
all:
	printf '%s\n' '#!/bin/sh' 'exit 0' > fixture
	printf '%s\n' "$$CMAKE_BUILD_PARALLEL_LEVEL" > jobs
	chmod +x fixture
install: all
	mkdir -p "$(PREFIX)/bin"
	cp fixture "$(PREFIX)/bin/fixture"
`)
	put(filepath.Join(upstream, ".gitignore"), "fixture\njobs\n")
	git(upstream, "add", ".")
	git(upstream, "commit", "-m", "first")
	b := localBuild{ID: "fixture", Clone: "fixture", Origin: origin, Recipe: "make", Prefix: ".local/opt/fixture", Binary: "bin/fixture", Activation: buildActivation{Kind: "symlink", Path: ".local/bin/fixture"}}
	a := App{Home: home, Repo: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
	r := &report{}
	if err := a.restoreLocalBuild(ctx, b, 6, r); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(home, thirdPartyRoot)
	clone := filepath.Join(root, b.Clone)
	if got, err := os.ReadFile(filepath.Join(clone, "jobs")); err != nil || string(got) != "6\n" {
		t.Fatalf("build jobs = %q (%v)", got, err)
	}
	if path, err := os.Readlink(filepath.Join(home, b.Activation.Path)); err != nil || path != filepath.Join(home, b.Prefix, b.Binary) {
		t.Fatal(path, err)
	}
	git(clone, "switch", "-c", "investigation")
	put(filepath.Join(upstream, "revision"), "latest")
	git(upstream, "add", ".")
	git(upstream, "commit", "-m", "latest")
	if err := a.restoreLocalBuild(ctx, b, 6, r); err != nil {
		t.Fatal(err)
	}
	if git(clone, "branch", "--show-current") != "master" || git(clone, "rev-parse", "HEAD") != git(upstream, "rev-parse", "HEAD") {
		t.Fatal("restore did not build latest master")
	}
	put(filepath.Join(clone, "local-edit"), "keep")
	if err := a.restoreLocalBuild(ctx, b, 6, r); err == nil || !strings.Contains(err.Error(), "dirty") {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(clone, "local-edit")); err != nil || string(got) != "keep" {
		t.Fatal("local edit changed", err)
	}
	reference := filepath.Join(root, "references", "fixture-reference")
	mkdir(reference)
	git(reference, "init")
	manifest := filepath.Join(home, thirdPartyManifest)
	for _, debug := range []bool{false, true} {
		r = &report{}
		if err := a.captureThirdParty(ctx, root, manifest, localBuilds{Version: 1, Tools: []localBuild{b}}, debug, r); err != nil {
			t.Fatal(err)
		}
		loaded, err := loadLocalBuilds(manifest)
		if err != nil || len(loaded.Tools) != 1 || loaded.Tools[0] != b {
			t.Fatal(loaded, err)
		}
		seen := false
		for _, e := range r.Events {
			if e.Status == "debug" && strings.Contains(e.Detail, "fixture-reference") {
				seen = true
			}
		}
		if seen != debug {
			t.Fatal("reference checkout leaked outside backup debug output")
		}
	}
	mkdir(filepath.Join(reference, "build/bin"))
	if err := os.WriteFile(filepath.Join(reference, "build/bin/tool"), []byte("fixture"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := a.captureThirdParty(ctx, root, manifest, localBuilds{Version: 1, Tools: []localBuild{b}}, false, r); err == nil || !strings.Contains(err.Error(), "unregistered") {
		t.Fatal("unregistered build missed", err)
	}
}

func TestThirdPartyManifestBoundaries(t *testing.T) {
	for _, input := range []string{"https://user:token@github.com/example/tool.git", "file:///tmp/tool", "git@github.com:example/tool.git\nhttps://github.com/example/tool.git"} {
		if publicOrigin(input) != "" {
			t.Fatal("accepted nonportable remote")
		}
	}
	if publicOrigin("git@github.com:example/tool.git") != "https://github.com/example/tool.git" || buildJobs(12) != 10 || buildJobs(1) != 1 {
		t.Fatal("normalization or jobs failed")
	}
}

func TestYaziRestoreBuildsAndActivatesBothBinaries(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	plan, err := loadLocalBuilds("../../../backups/external_tools/thirdparty-builds.json")
	if err != nil {
		t.Fatal(err)
	}
	var b localBuild
	for _, tool := range plan.Tools {
		if tool.ID == "yazi" {
			b = tool
		}
	}
	if b.ID == "" {
		t.Fatal("no Yazi tool")
	}
	upstream, bin := filepath.Join(home, "upstream"), filepath.Join(home, "bin")
	for _, p := range []string{upstream, bin} {
		if err := os.MkdirAll(p, 0755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	t.Setenv("GIT_CONFIG_COUNT", "1")
	t.Setenv("GIT_CONFIG_KEY_0", "url."+upstream+".insteadOf")
	t.Setenv("GIT_CONFIG_VALUE_0", b.Origin)
	ctx := context.Background()
	for _, args := range [][]string{{"init", "-b", "main"}, {"-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "fixture"}} {
		if _, err := localGit(ctx, upstream, args...); err != nil {
			t.Fatal(err)
		}
	}
	script := `#!/bin/sh
set -eu
case "$*" in
 'run stable rustc --version'|'run stable cargo --version') exit 0 ;;
 'run stable cargo build --release --locked --jobs 7 --target-dir '*" --package yazi-fm --package yazi-cli")
  mkdir -p "${10}/release"
  for p in ya yazi; do printf '#!/bin/sh\nprintf "%%s\\n" %s-fixture\n' "$p" > "${10}/release/$p"; chmod +x "${10}/release/$p"; done ;;
 *) exit 91 ;;
esac
`
	if err := os.WriteFile(filepath.Join(bin, "rustup"), []byte(script), 0755); err != nil {
		t.Fatal(err)
	}
	a := App{Home: home, Repo: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
	if err := a.restoreLocalBuild(ctx, b, 7, &report{}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"ya", "yazi"} {
		dst := filepath.Join(home, ".local/opt/yazi/bin", name)
		link := filepath.Join(home, ".local/bin", name)
		if got, err := os.Readlink(link); err != nil || got != dst {
			t.Fatalf("%s: %q (%v)", name, got, err)
		}
		if got, err := exec.Command(link, "--version").Output(); err != nil || string(got) != name+"-fixture\n" {
			t.Fatalf("%s: %q (%v)", name, got, err)
		}
	}
	clone := filepath.Join(home, b.sourcePath())
	if got, err := localGit(ctx, clone, "branch", "--show-current"); got != "main" || err != nil {
		t.Fatal(got, err)
	}
}
