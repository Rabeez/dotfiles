package recovery

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestProgrammingBackupOnlyWritesAfterReviewAndVerifies(t *testing.T) {
	for _, tc := range []struct {
		mode, want     string
		copies, checks int
	}{
		{"preview", "", 0, 0}, {"decline", "declined", 0, 0}, {"bad comparison", "comparison", 0, 0},
		{"destination changed", "destination changed", 0, 0}, {"same count different path", "comparison changed", 0, 0},
		{"copy failed", "upload may be partial", 1, 0}, {"verification failed", "not verified", 1, 1}, {"success", "", 1, 1},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			const dest = "backblaze-main:fixture/Programming"
			home := t.TempDir()
			src := filepath.Join(home, "Programming")
			if err := os.Mkdir(src, 0700); err != nil {
				t.Fatal(err)
			}
			var copied, checked int
			confirmed := false
			run := func(_ context.Context, args ...string) ([]byte, error) {
				if len(args) < 3 || args[1] != src || args[2] != dest {
					t.Fatalf("wrong transfer boundary: %v", args)
				}
				switch args[0] {
				case "copy":
					if !slices.Contains(args, "--checksum") {
						t.Fatal("copy did not use checksums")
					}
					if slices.Contains(args, "--dry-run") {
						index := slices.Index(args, "--combined")
						if index < 0 || index+1 >= len(args) {
							t.Fatal("missing private comparison output")
						}
						data := "+ source-name\n- remote-only\n"
						if tc.mode == "bad comparison" {
							data = "! unreadable-name\n"
						}
						if tc.mode == "same count different path" && confirmed {
							data = "+ another-source\n- remote-only\n"
						}
						if tc.mode == "success" && confirmed {
							data = "- remote-only\n+ source-name\n"
						}
						return nil, os.WriteFile(args[index+1], []byte(data), 0600)
					}
					if !confirmed {
						t.Fatal("unconfirmed upload")
					}
					copied++
					for _, arg := range args {
						if strings.HasPrefix(arg, "--delete") {
							t.Fatal("copy would prune remote data")
						}
					}
					if tc.mode == "copy failed" {
						return nil, errors.New("fixture write error")
					}
				case "check":
					if copied == 0 || !slices.Contains(args, "--one-way") {
						t.Fatal("verification must allow remote-only files and follow upload")
					}
					checked++
					if tc.mode == "verification failed" {
						return nil, errors.New("fixture mismatch")
					}
				default:
					t.Fatalf("unexpected Programming operation: %v", args)
				}
				return nil, nil
			}
			a := App{Home: home, Out: io.Discard, ErrOut: io.Discard, JSON: true}
			r := &report{}
			recheck := func() error {
				if tc.mode == "destination changed" {
					return errors.New("destination changed")
				}
				return nil
			}
			confirm := func(context.Context, string) error {
				if tc.mode == "preview" {
					t.Fatal("preview requested confirmation")
				}
				if tc.mode == "decline" {
					return errDeclined
				}
				confirmed = true
				return nil
			}
			err := a.backupProgramming(context.Background(), run, src, dest, tc.mode != "preview", r, recheck, confirm)
			if (err == nil) != (tc.want == "") || err != nil && !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
			if copied != tc.copies || checked != tc.checks {
				t.Fatalf("%d uploads, %d verifications", copied, checked)
			}
			for _, e := range r.Events {
				if strings.Contains(e.Detail, "source-name") {
					t.Fatal("comparison path disclosed")
				}
				if e.Status == "verified" && tc.mode != "success" {
					t.Fatal("unverified upload reported success")
				}
			}
		})
	}
}
