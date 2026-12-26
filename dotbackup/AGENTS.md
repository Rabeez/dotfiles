# dotbackup

## CLI presentation is part of the contract

- Every slow or blocking step must show progress immediately in a terminal. Use a labeled spinner for unknown-duration work (including authorization, remote reads, encryption, transfers, verification, and post-confirmation rechecks). Use a counted progress bar when the total is known, such as plist domains or Gatekeeper app assessments. Use the shared presentation helpers in `internal/recovery/display.go`.
- Audit **all** paths when changing a workflow: default preview, online preflight, apply before and after confirmation, and failure/cancellation. Don't leave a silent gap between the heading and a prompt or after the prompt. End each animation before showing a prompt or writing durable outcome rows.
- Keep human reports visually consistent: headings and dividers, colored statuses, dim secondary text and paths, actionable failure details, and a final divider with summary and elapsed time (`8sec`, `2min 8sec`). Successful previews show a highlighted, copyable apply command that preserves selections, or explain why apply is unavailable.
- On failure, say what operation failed and show the underlying cause when safe. Keep secrets and unsanitized diagnostics out of terminal reports and JSON; surface a private diagnostic log when appropriate. Keep JSON undecorated and non-TTY output readable without animation.
- Verify progress in a pseudo-terminal with deliberately slow mocks; test both sides of confirmation and confirm that failures leave a clean report. Tests should assert useful behavior, not exact spinner frames or incidental formatting. Do not use live backup destinations for presentation tests.

## Module boundaries and command contract

- Keep the Go module in `dotbackup/` and reviewed backup inputs in repo-root [`backups/`](../backups/). Keep secrets, private snapshots, logs, checkpoints, rollback captures, and staged recoveries out of Git. Stow must not deploy the module or backup inventories into `$HOME`.
- Keep `cmd/dotbackup` thin. Cobra wiring belongs in `internal/cli`, orchestration in `internal/recovery`, and independently testable policies and transforms in their owning packages. [`manifest.json`](manifest.json) and `internal/registry` own the target and service policy; don't duplicate target lists in help or completion, or let the manifest supply arbitrary executables or widen a remote boundary.
- Build with the version and dependencies in `go.mod` and `go.sum`; module downloads are allowed, vendoring isn't needed. Use `make build`, `make test`, and `make install`; install links to the checkout binary without replacing an unrelated entry.
- Port workflow logic to Go. Call necessary external binaries directly with explicit arguments and context cancellation, bounded output, and deliberate environment handling. Do not dispatch to legacy recovery scripts. Non-recovery setup helpers may still be invoked by the setup workflow. The shell wrappers only forward arguments to the installed CLI.
- Default backup and restore, `--preview`, and `--dry-run` are local and non-mutating. Help, completion, and local `doctor` don't need credentials or network. `--online` explicitly permits read-only service requests, not publication or restore. Only `--apply` permits writes; remote transfers still require a fresh, explicit TTY confirmation. Never infer consent from a previous preview, selection flag, or checkpoint. Preserve the versioned JSON report and nonzero status for incomplete operations.

## Credentials and service boundaries

- Use separate least-privilege keys for Programming, bookmark publishing, and Floccus reading. Never put credentials or passphrases in command arguments, config examples, reports, fixtures, or source. Don't print private input or raw provider responses. Use synthetic values in tests and report validation errors by field name, not value.
- Programming uses the native rclone `backblaze-main` B2 remote with the default endpoint. Resolve the destination from `DOTFILES_B2_DEST` or private `destination.local`; require `backblaze-main:BUCKET/Programming[/subpath]`. Stage only the required stanza in a private temporary config, strip rclone/B2 overrides during execution, and remove the staged config afterward. Don't use an arbitrary remote, endpoint, or bucket-root destination.
- Bookmark credentials live in `~/Library/Application Support/dotfiles-bookmarks/publisher.json`. Read a bounded, user-owned private regular file, never a symlink. Require `id`, `secret`, `bucketId`, and `passphrase`, tolerate extra metadata, reject duplicate keys, and use the HTTP Basic-auth secret verbatim rather than applying rclone's config-file character rules. Don't rewrite the user's config during validation.
- Before using bookmark credentials, verify the authorization response restricts the publisher to the configured bucket and `Bookmarks/live/helium.xbel` prefix with only `listFiles`, `readFiles`, and `writeFiles`. Still match the **exact object** in listing, metadata, download, and upload. Validate HTTPS endpoints and don't follow redirects with credentials. Floccus uses its separate read-only key; never widen publisher permissions to delete versions or administer the bucket.

## Recovery invariants

| Workflow | Preserve these guarantees |
| --- | --- |
| Programming backup | Compare before upload, confirm and recheck, use checksums, and verify the copy. Retain remote-only files; don't substitute `sync` or delete. Apply the same exclusions across inventory, transfer, and verification. |
| Programming restore | Refuse empty inventories and insufficient space. Stage under a fresh private `Programming-restore.*` directory, not `~/Programming`. Keep `INCOMPLETE` until `rclone check --download` succeeds. |
| Bookmark publish | Discover and select a concrete browser/profile, capture a stable tree, authenticate the current cloud root, and independently guard source switches and empty trees. After confirmation, revalidate source, tree, and cloud version under the local publish lock. Preserve the Floccus XBEL and encryption formats. Verify exact uploaded bytes and the current version before recording success; retain B2 history. |
| Bookmark restore | Pin and authenticate a concrete B2 version. Stage private XBEL and HTML, or replace explicitly selected local Helium bookmark roots after separate TTY confirmation. Require a closed profile, reject account bookmark stores, recheck the cloud version and local files, and retain exact private rollback inputs. |
| macOS preferences | Capture allowlisted settings only. Stage same-machine rollback inputs, including absent domains, and validate incoming snapshots before mutating preferences. Merge managed keys without wiping unrelated settings. Finder favorites are private and only restored for the same home and macOS major version. |
| Packages and GUI settings | Validate inventories before applying; install missing packages without requesting Homebrew upgrades. Capture allowlisted plist keys, explicit files, or typed settings, not entire app profiles. Preserve prior snapshots on missing sources or failed captures. Don't duplicate configs owned by Stow. For new apps check how a fresh Mac installs and restores them; exclude credentials, licenses, caches, sessions, and databases. |
| Gatekeeper | Never disable Gatekeeper globally. Reassess the exact app, bundle identifier, and signed build against the saved exception before applying it. A mismatch stays manual. |
| Setup | Keep Step 0 bootstrap separate from Step 1 configuration and Step 2 recovery. Persist outcomes privately, block only steps with failed prerequisites, preserve independent progress, and support targeted retries. Remote recovery keeps its own confirmation. |

Use bounded parsing and safe writes via `internal/safefile`. Validate before replacing files, keep unrelated live settings, and don't silently follow unexpected links. For an interrupted or partial operation, preserve the recovery artifact, explain what may have changed, and give the operator a safe next step.

## Verification before handoff

```sh
cd ~/dotfiles/dotbackup
make build test
go test -race ./...
go vet ./...
```

- Test behavior using temporary homes/checkouts, synthetic inputs, mocked executables, or in-memory HTTP transports. Assert that failed or declined operations don't write, failed captures preserve the prior file, verification failures leave clear incomplete state, errors identify the failed step without leaking secrets, and retries affect only relevant checkpoints. Don't freeze command order, cosmetic strings, or spinner frames unless they are the contract being tested.
- For remote changes, exercise scoped credentials and destinations, source and destination changes after confirmation, transfer verification, and recovery from a pinned version. For bookmark format changes, test independent wire fixtures, not only a round trip through the same encoder and decoder. Mocked tests aren't proof of live B2/Floccus interoperability; report that difference and get authorization before any live rehearsal.
- Verify CLI changes through the entry point: help, completion, JSON, and relevant preview/apply paths. Run local preview with networking blocked for remote changes. For terminal changes, use a pseudo-terminal at a normal and narrow width and check slow success, failure, and cancellation. Rebuild the binary used by the install symlink before saying a fix is available locally.
