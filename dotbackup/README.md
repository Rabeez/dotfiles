# dotbackup

A Go CLI for backing up and restoring this dotfiles checkout: packages and portable app settings, macOS preferences, Programming files, and browser bookmarks.

## Install

```sh
cd ~/dotfiles/dotbackup
make install
```

`make install` builds `bin/dotbackup` and symlinks it into `/usr/local/bin` without overwriting an existing entry. If that directory isn't writable, use `make install BINDIR="$HOME/.local/bin"` and put it on `PATH`. The link depends on keeping the checkout in place.

Use the Go version in `go.mod`. The build downloads pinned dependencies when needed. On a fresh Mac, use the [setup scripts](../docs/setup-new-mac.md#run-the-three-steps) to install the CLI and Zsh completion.

## Use

```sh
dotbackup doctor
dotbackup backup external_tools
dotbackup backup external_tools --apply
dotbackup restore mac_system --apply
dotbackup restore programming_data --online
dotbackup restore bookmarks --apply
```

Plans are local and read-only. `--online` queries the configured remote without transferring a backup or applying changes. `--apply` enables writes; remote transfers also require confirmation in a terminal. Use `--json` for a versioned report. `--repo` selects a checkout (default `~/dotfiles`); only the `personal` profile exists.

Review changes under [`backups/`](../backups/) before committing. macOS restore saves same-machine rollback inputs before applying changes. Programming recovery verifies an isolated download; bookmark recovery stages XBEL and importable HTML without modifying a browser. Neither merges into live data.

Configure a native B2 rclone remote named `backblaze-main` with a dedicated Programming key. Set `DOTFILES_B2_DEST` (or put the destination in a mode-`600` `dotbackup/destination.local`) to `backblaze-main:BUCKET/Programming[/subpath]`. For bookmarks, see the [private publisher configuration](docs/bookmarks.md). `dotbackup backup bookmarks` previews the local source without B2 access. Add `--online` to compare it with the cloud root without publishing, or `--apply` to check the cloud root and confirm publishing in a terminal. Use `--browser helium/Default` (or another browser/profile) to bypass the picker. The `backup` and `restore` shell commands are shorthand for `dotbackup backup` and `dotbackup restore`.

See [Programming recovery](docs/programming.md) and [package and app settings recovery](docs/external-tools.md) for details.

## Develop

```sh
make build
make test
go vet ./...
```

`cmd/dotbackup` is the entry point. `internal/cli` wires Cobra, `internal/recovery` runs the recovery workflows, and `internal/bookmarks`, `internal/registry`, and `internal/safefile` hold independently testable logic. Tests use synthetic data and private temporary directories, not live backup accounts.
