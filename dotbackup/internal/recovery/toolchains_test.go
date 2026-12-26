package recovery

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"dotbackup/internal/registry"
)

func TestToolchainsAndDirectPackageRestore(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(home, "bin")
	managed := filepath.Join(home, "node/bin")
	target := filepath.Join(home, "backups/external_tools")
	for _, dir := range []string{bin, managed, target} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	log := filepath.Join(home, "calls")
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("CALLS", log)
	t.Setenv("NODE_BIN", managed)
	write := func(path, text string, mode os.FileMode) {
		t.Helper()
		if err := os.WriteFile(path, []byte(text), mode); err != nil {
			t.Fatal(err)
		}
	}
	stub := func(name, body string) {
		t.Helper()
		write(filepath.Join(bin, name), "#!/bin/sh\nset -eu\nprintf '%s %s\\n' \"${0##*/}\" \"$*\" >> \"$CALLS\"\n"+body, 0755)
	}
	stub("fnm", `case "$*" in
 'install 24 --progress=never --latest') printf '#!/bin/sh\nexit 0\n' > "$NODE_BIN/node"; chmod +x "$NODE_BIN/node" ;;
 'default 24') ;;
 'exec --using=24 -- node -p process.execPath') test -x "$NODE_BIN/node"; printf '%s\n' "$NODE_BIN/node" ;;
 'exec --using=24 -- npm install --global pnpm@10') printf '#!/bin/sh\n' > "$NODE_BIN/pnpm"; chmod +x "$NODE_BIN/pnpm" ;;
 'exec --using=24 -- pnpm --version'|*'pnpm --version') printf '10.1.0\n' ;;
 'exec --using=24 -- npm --version') printf '11.0.0\n' ;;
 'exec --using=24 -- npm root --global') printf '%s/node_modules\n' "$NODE_BIN" ;;
 'exec --using=24 -- npm install --global fixture') ;;
 *) exit 91 ;;
esac
`)
	stub("rustup", `case "$*" in
 'toolchain install stable --profile default --no-self-update'|'default stable'|'run stable rustc --version'|'run stable cargo --version') ;;
 *) exit 92 ;;
esac
`)
	stub("go", `test "$GOTOOLCHAIN" = auto && test "$*" = version`+"\n")
	stub("uv", `case "$*" in 'python install 3.13 --upgrade'|'python find --managed-python 3.13') ;; *) exit 93;; esac`+"\n")
	stub("bun", `test "$*" = --version`+"\n")
	stub("npm", "exit 94\n")
	a := App{Repo: home, Home: home, JSON: true, Out: io.Discard, ErrOut: io.Discard}
	ctx := context.Background()
	if err := a.freshToolchains(ctx, &report{}); err != nil {
		calls, _ := os.ReadFile(log)
		t.Fatalf("%v:\n%s", err, calls)
	}
	write(filepath.Join(target, "NPMfile"), "fixture\npnpm\n", 0600)
	group := registry.Target{Source: "backups/external_tools", Groups: []registry.Group{{ID: "npm", Tool: "npm", Inventory: "NPMfile"}}}
	if err := a.packages(ctx, "restore", group, Options{Apply: true, Group: "npm"}, &report{}); err != nil {
		calls, _ := os.ReadFile(log)
		t.Fatalf("%v:\n%s", err, calls)
	}
	raw, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	trace := string(raw)
	for _, want := range []string{"fnm default 24", "fnm exec --using=24 -- npm install --global pnpm@10", "rustup default stable", "go version", "uv python install 3.13 --upgrade", "fnm exec --using=24 -- npm install --global fixture"} {
		if !strings.Contains(trace, want) {
			t.Errorf("missing %q in %s", want, trace)
		}
	}
	if strings.Contains(trace, "npm install --global pnpm\n") || strings.Contains(trace, "\nnpm ") {
		t.Fatal("restore used the ambient npm or upgraded pnpm outside its supported major")
	}
}

func TestToolchainSetupDependencies(t *testing.T) {
	m, err := registry.Load("../../..")
	if err != nil {
		t.Fatal(err)
	}
	tasks := (App{}).setupTasks(m)
	have := map[string]setupTask{}
	for _, task := range tasks {
		have[task.id] = task
	}
	for _, id := range []string{"packages_cargo", "packages_go", "packages_uv", "packages_npm", "packages_pnpm", "packages_yarn", "packages_bun", "pi_check"} {
		if len(have[id].needs) != 1 || have[id].needs[0] != "toolchains" {
			t.Errorf("%s can start before toolchains", id)
		}
	}
	if len(have["toolchains"].needs) != 1 || have["toolchains"].needs[0] != "homebrew" {
		t.Fatal("toolchains can run before Homebrew")
	}
	bin, args := packageCommand("uv", "tool", "install", "fixture")
	if bin != "uv" || strings.Join(args, " ") != "tool install --managed-python --python 3.13 fixture" {
		t.Fatal(bin, args)
	}
}
