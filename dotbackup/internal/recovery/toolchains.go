package recovery

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
)

const setupNode = "24"    // Supported LTS major, also used by Pi setup.
const toolPython = "3.13" // Stable, supported minor for isolated uv CLI environments.

func nodeCommand(bin string, args ...string) (string, []string) {
	return "fnm", append([]string{"exec", "--using=" + setupNode, "--", bin}, args...)
}

func packageCommand(tool string, args ...string) (string, []string) {
	switch tool {
	case "npm", "pnpm", "yarn":
		return nodeCommand(tool, args...)
	case "cargo":
		return "rustup", append([]string{"run", "stable", "cargo"}, args...)
	case "uv":
		if len(args) >= 2 && args[0] == "tool" && args[1] == "install" {
			return "uv", append([]string{"tool", "install", "--managed-python", "--python", toolPython}, args[2:]...)
		}
	}
	return tool, args
}

func (a App) runPackageCommand(ctx context.Context, tool string, limit int, args ...string) ([]byte, error) {
	bin, argv := packageCommand(tool, args...)
	var env []string
	if tool == "go" {
		env = append(os.Environ(), "GOTOOLCHAIN=auto")
	}
	if tool == "pnpm" {
		home, err := plainSettingsPath(a.Home, "Library/pnpm")
		if err != nil {
			return nil, err
		}
		env = append(os.Environ(), "PNPM_HOME="+home, "PATH="+home+string(os.PathListSeparator)+os.Getenv("PATH"))
	}

	return commandOutput(ctx, bin, env, limit, argv...)
}

func nodePath(ctx context.Context) (string, error) {
	bin, args := nodeCommand("node", "-p", "process.execPath")
	raw, err := commandOutput(ctx, bin, nil, 8192, args...)
	path := strings.TrimSpace(string(raw))
	if err != nil {
		return "", err
	}
	if !filepath.IsAbs(path) || filepath.Base(path) != "node" || !executable(path) {
		return "", errors.New("fnm did not return a valid Node executable")
	}
	return path, nil
}

// prepareToolchain only touches the selected ecosystem. Fresh-system setup
// refreshes managed versions; a direct restore prepares missing ones on demand.
func (a App) prepareToolchain(ctx context.Context, tool string, refresh bool) error {
	run := func(bin string, args ...string) error {
		_, err := commandOutput(ctx, bin, nil, 8<<20, args...)
		return err
	}
	switch tool {
	case "npm", "pnpm", "yarn":
		path, err := nodePath(ctx)
		if refresh || err != nil {
			args := []string{"install", setupNode, "--progress=never"}
			if refresh {
				args = append(args, "--latest")
			}
			if err := run("fnm", args...); err != nil {
				return fmt.Errorf("install Node %s with fnm: %w", setupNode, err)
			}
			path, err = nodePath(ctx)
		}
		if err != nil {
			return err
		}
		if refresh {
			if err := run("fnm", "default", setupNode); err != nil {
				return err
			}
		}
		if tool != "npm" {
			if tool == "pnpm" {
				home, err := plainSettingsPath(a.Home, "Library/pnpm")
				if err != nil {
					return err
				}
				if err := os.MkdirAll(home, 0755); err != nil {
					return err
				}
			}
			spec, major := "pnpm@10", "10."
			if tool == "yarn" {
				spec, major = "yarn@1", "1."
			} // Yarn Classic supports `yarn global`.
			local := filepath.Join(filepath.Dir(path), tool)
			var ok bool
			if executable(local) {
				bin, args := nodeCommand(local, "--version")
				raw, err := commandOutput(ctx, bin, nil, 8192, args...)
				ok = err == nil && strings.HasPrefix(strings.TrimSpace(string(raw)), major)
			}
			if refresh || !ok {
				bin, args := nodeCommand("npm", "install", "--global", spec)
				if err := run(bin, args...); err != nil {
					return fmt.Errorf("install %s in fnm Node %s: %w", spec, setupNode, err)
				}
				if !executable(local) {
					return fmt.Errorf("%s was not installed alongside fnm Node %s; check npm prefix", tool, setupNode)
				}
			}
		}
	case "cargo":
		if refresh || run("rustup", "run", "stable", "rustc", "--version") != nil {
			if err := run("rustup", "toolchain", "install", "stable", "--profile", "default", "--no-self-update"); err != nil {
				return err
			}
		}
		if refresh {
			if err := run("rustup", "default", "stable"); err != nil {
				return err
			}
		}
		if err := run("rustup", "run", "stable", "rustc", "--version"); err != nil {
			return err
		}
	case "uv":
		if refresh || run("uv", "python", "find", "--managed-python", toolPython) != nil {
			args := []string{"python", "install", toolPython}
			if refresh {
				args = append(args, "--upgrade")
			}
			if err := run("uv", args...); err != nil {
				return err
			}
		}
		return run("uv", "python", "find", "--managed-python", toolPython)
	}
	versionArg := "--version"
	if tool == "go" {
		versionArg = "version"
	}
	_, err := a.runPackageCommand(ctx, tool, 1<<20, versionArg)
	return err
}

func (a App) freshToolchains(ctx context.Context, r *report) error {
	a.section("Programming toolchains")
	var failed []string
	for _, tool := range []string{"go", "cargo", "pnpm", "uv", "bun"} {
		label := tool
		switch tool {
		case "cargo":
			label = "Rust stable (rustc and Cargo)"
		case "pnpm":
			label = "fnm Node " + setupNode + " LTS (npm and pnpm 10)"
		case "uv":
			label = "uv-managed Python " + toolPython
		}
		err := a.progress(ctx, "Preparing "+label, func() error { return a.prepareToolchain(ctx, tool, true) })
		if err != nil {
			failed = append(failed, tool)
			a.record(r, label, "failed", a.localCause(err), "")
			continue
		}
		a.record(r, label, "verified", "Ready for package restore", "")
	}
	if len(failed) > 0 {
		return fmt.Errorf("toolchain preparation failed: %s", strings.Join(failed, ", "))
	}
	return nil
}

func scopedToolchain(tool string) bool {
	return slices.Contains([]string{"go", "cargo", "npm", "pnpm", "yarn", "uv", "bun"}, tool)
}

func resolvedNodeScript(ctx context.Context, path string, args ...string) (*exec.Cmd, error) {
	if _, err := nodePath(ctx); err != nil {
		return nil, fmt.Errorf("Node %s is unavailable; retry the toolchains step: %w", setupNode, err)
	}
	bin, argv := nodeCommand(path, args...)
	return exec.CommandContext(ctx, bin, argv...), nil
}
