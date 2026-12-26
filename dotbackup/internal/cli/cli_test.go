package cli

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"dotbackup/internal/recovery"
	"dotbackup/internal/registry"
)

func TestLocalPlanAndCompletion(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	t.Setenv("DOTFILES_B2_DEST", "backblaze-main:fixture/Programming/test")
	for _, args := range [][]string{{"doctor", "--json"}, {"restore", "programming_data", "--json"}, {"backup", "browser", "--only", "bookmarks", "--preview", "--json"}, {"__complete", "restore", "pro"}} {
		out := new(bytes.Buffer)
		a := recovery.App{Repo: "../../..", Home: t.TempDir(), In: os.Stdin, Out: out, ErrOut: out}
		c := rootCommand(&a)
		c.SetArgs(args)
		if err := c.Execute(); err != nil {
			t.Fatal(err)
		}
		if out.Len() == 0 || bytes.Contains(out.Bytes(), []byte("\x1b")) {
			t.Fatalf("unexpected output: %q", out.Bytes())
		}
	}
}
func TestManifestFailsClosed(t *testing.T) {
	orig, e := os.ReadFile("../../manifest.json")
	if e != nil {
		t.Fatal(e)
	}
	for _, test := range [][]byte{bytes.Replace(orig, []byte(`"version": 1`), []byte(`"version": 1,"version": 1`), 1), bytes.Replace(orig, []byte(`"backups/mac_system"`), []byte(`"../mac_system"`), 1), bytes.Replace(orig, []byte(`"b2-native"`), []byte(`"arbitrary"`), 1), append(orig, []byte(`{}`)...)} {
		repo := t.TempDir()
		dir := filepath.Join(repo, "dotbackup")
		if e := os.Mkdir(dir, 0700); e != nil {
			t.Fatal(e)
		}
		if e := os.WriteFile(filepath.Join(dir, "manifest.json"), test, 0600); e != nil {
			t.Fatal(e)
		}
		if _, e := registry.Load(repo); e == nil {
			t.Fatal("accepted invalid manifest")
		}
	}
}
func TestProgrammingBoundary(t *testing.T) {
	for _, s := range []string{"backblaze-main:bucket/Programming", "backblaze-main:bucket/Programming/nested folder"} {
		if e := registry.ValidateProgrammingDestination(s); e != nil {
			t.Fatal(e)
		}
	}
	for _, s := range []string{"backblaze-main:bucket", "backblaze-main:bucket/Bookmarks", "backblaze-main:bucket/Programming/../Bookmarks", "backblaze-main:bucket/Programming/", "s3:bucket/Programming", "backblaze-main:bucket/Programming/%2e%2e", "backblaze-main:bucket/Programming//test"} {
		if e := registry.ValidateProgrammingDestination(s); e == nil {
			t.Fatal(s)
		}
	}
}

func TestCompletionUsesCurrentManifest(t *testing.T) {
	repo := t.TempDir()
	dir := filepath.Join(repo, "dotbackup")
	if e := os.Mkdir(dir, 0700); e != nil {
		t.Fatal(e)
	}
	raw, e := os.ReadFile("../../manifest.json")
	if e != nil {
		t.Fatal(e)
	}
	raw = bytes.Replace(raw, []byte("Browser bookmarks, settings and extensions"), []byte("Fixture live label"), 1)
	if e := os.WriteFile(filepath.Join(dir, "manifest.json"), raw, 0600); e != nil {
		t.Fatal(e)
	}
	out := new(bytes.Buffer)
	a := recovery.App{Repo: repo, Home: t.TempDir(), In: os.Stdin, Out: out, ErrOut: out}
	cmd := rootCommand(&a)
	cmd.SetArgs([]string{"__complete", "restore", "bro"})
	if e := cmd.Execute(); e != nil {
		t.Fatal(e)
	}
	if !bytes.Contains(out.Bytes(), []byte("browser\tFixture live label")) {
		t.Fatal(out.String())
	}
}

func TestPreviewShowsRunnableApplyCommand(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"backup", "external_tools", "--group", "homebrew", "--dry-run"}, "dotbackup backup external_tools --group homebrew --apply"},
		{[]string{"restore", "mac_system"}, "dotbackup restore mac_system --apply"},
		{[]string{"setup", "2", "--retry", "mac_system"}, "dotbackup setup 2 --retry 'mac_system' --apply"},
	} {
		repo, e := filepath.Abs("../../..")
		if e != nil {
			t.Fatal(e)
		}
		out := new(bytes.Buffer)
		a := recovery.App{Repo: repo, Home: filepath.Dir(repo), In: os.Stdin, Out: out, ErrOut: out}
		// The fixture checkout may not be named dotfiles on CI.
		if filepath.Base(repo) != "dotfiles" {
			tc.want = "dotbackup --repo '" + repo + "'" + tc.want[len("dotbackup"):]
		}
		c := rootCommand(&a)
		c.SetArgs(tc.args)
		if e := c.Execute(); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(out.Bytes(), []byte("To apply: "+tc.want)) || bytes.Contains(out.Bytes(), []byte("\x1b")) {
			t.Fatal(out.String())
		}
	}
}
