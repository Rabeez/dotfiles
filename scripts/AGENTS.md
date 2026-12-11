# Personal shell scripts

Apply this guide to first-party shell scripts, including launchers, CLI entry points, the helpers they execute or source, and app-invoked scripts elsewhere in the repo. Read the subsystem’s maintainer notes as well. Use these conventions for new and changed code; don’t rewrite unrelated scripts just to normalize their style.

## Portability and invocation

- Prefer POSIX shell syntax and portable utility options wherever practical. Use `#!/usr/bin/env sh` for new standalone POSIX scripts. If a change cannot reasonably be POSIX, explain the blocker and alternatives and ask in the agent session before choosing or extending a non-POSIX dependency. For an approved shell-specific script, use `#!/usr/bin/env bash` (or the actual required interpreter). Keep existing host-required interpreter paths unless you’ve verified the host’s launch contract. Don’t relabel Bash syntax as `sh`.
- Sourced files get their interpreter from the caller, not a shebang. Check every supported caller before changing a shared helper, especially helpers sourced by both Bash and Zsh. POSIX shell syntax is still useful for a macOS-only task; explicitly identify and check required macOS, Homebrew, GNU, or app tools rather than assuming an interactive `PATH`.
- Keep `scripts/utilities/` wrappers thin: forward arguments exactly with `exec … "$@"` and leave behavior and output to the real entry point. Keep the rest of `scripts/` off `PATH`. Resolve helper paths independently of the caller’s working directory. Follow app bindings, wrappers, dispatchers, and sourced modules through to the implementation before changing a workflow.

## Logs and terminal output

- Reuse [`lib/log.sh`](lib/log.sh) for human-facing logs and `log_header` for substantial workflows. Reuse [`lib/checks.sh`](lib/checks.sh) for dependency checks where it fits; its `require_cmd` expects `log_error` to be loaded. The logger currently calls `gum` directly, so don’t use it to report that `gum` itself is missing. Use plain `printf` or a shared fallback before dependencies are available, especially for bootstrap, `--help`, and local read-only previews.
- **Error** (`log_error`): a step failed or cannot proceed. Say what failed and, when useful, what was left intact or how to recover. Return the appropriate nonzero status; a log call isn’t error handling.
- **Warn** (`log_warn`): a meaningful skip, fallback, risk, or manual follow-up. Don’t warn for expected no-ops, cancellation, or routine progress.
- **Info** (`log_info`): milestones, outcomes, and next steps the user needs to see. **Debug** (`log_debug`): per-item checks, timing, and troubleshooting detail; keep it out of default output rather than relying on the level label alone to hide it.
- Use presentation to make output scannable: a header for a substantial task, highlighted key labels or actions, bullets for short lists, and a dim footer for secondary context or next steps. Don’t dim warnings or essential actions. See [`backup_system/lib/preview.sh`](backup_system/lib/preview.sh) for headings, bullets, and a preview footer with a plain-text fallback. Reuse or extend a shared helper rather than copying Gum or ANSI styling across scripts. Avoid repeating a header or status in both launcher and backend.
- Style only human-facing terminal output. Keep plain output legible without ANSI styling when redirected or when styling is unavailable. Keep stdout clean when it carries data or a selection; send diagnostics to stderr or the UI channel the caller expects. Don’t strip intentional app protocol escapes or picker formatting: check what consumes the stream first.

## Preserve workflow boundaries

- Keep existing flags, exit status, preview/apply boundaries, and confirmations consistent from entry point to backend. Backup and restore preview by default; Backblaze requires separate invocation and transfer confirmation. Don’t pull it into routine Mac setup.
- For script changes, check syntax under the declared interpreter and exercise both the public entry point and the affected backend behavior. Check help, preview, redirected output, and missing dependencies where relevant; use disposable paths or stubbed tools instead of real writes to the user’s machine or cloud storage.
