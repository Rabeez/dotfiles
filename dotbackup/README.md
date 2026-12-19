# dotbackup

A Go CLI for backing up and restoring packages, portable app settings, macOS preferences, Programming files, and browser bookmarks.

## Install

Use [Step 0 of Mac setup](../docs/setup-new-mac.md#run-the-three-steps) for the standalone CLI and Zsh completion. To install a development build instead, use the Go version in `go.mod`:

```sh
cd ~/dotfiles/dotbackup
make install
```

This builds `bin/dotbackup` and symlinks it into `/usr/local/bin` without overwriting an existing entry. If that directory is not writable, use `make install BINDIR="$HOME/.local/bin"` and put it on `PATH`. The link depends on keeping the checkout in place.

## Use

See [Back up and restore](../docs/backup-and-restore.md) for preview and apply commands, options, and recovery limits. The [package and app settings](docs/external-tools.md), [Programming](docs/programming.md), and [bookmark](docs/bookmarks.md) guides cover target-specific setup.

## Develop

```sh
make build
make test
go vet ./...
```

`cmd/dotbackup` is the entry point. `internal/cli` wires Cobra, `internal/recovery` runs the recovery workflows, and `internal/bookmarks`, `internal/registry`, and `internal/safefile` hold independently testable logic. Tests use synthetic data and private temporary directories, not live backup accounts.
