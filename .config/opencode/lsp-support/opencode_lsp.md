# OpenCode V2 LSP integration

## Provenance

Vendored from https://github.com/christensenjairus/opencode-v2-lsp-support
at **e055c985c4aeef9a557093832bf2c36fbe99a549** (2026-11-05).
Original MIT license and copyright are in `LICENSE`. No nested Git repository,
gitlink, or tracked `node_modules` is required. `README.md`, `index.ts`, examples,
and the upstream regression suite are retained as upstream reference, not the
local entrypoint's specification.

`package.json` exports **`local.ts`**, a V2-only `{ id, setup }` server plugin,
plus the local TUI sidebar and read-only status RPC.
It uses `ctx.tool.transform` and `ctx.tool.hook("execute.after", ...)`, as documented
at https://opencode.ai/docs/build/plugins/server/. It does not use V1 plugin hooks.

## Install / verify

```sh
bash ~/.config/opencode/lsp-support/opencode_lsp_setup.sh
```

Use a current Node with TypeScript stripping (tested here with Node 23.4.0 and
`--experimental-strip-types`; Node 24+ recommended). `npm ci --ignore-scripts`
installs only locked `smol-toml@1.9.1`. Language servers must already be installed
through Mason. Nothing downloads or upgrades language servers.

The global `opencode.json` adds `"./lsp-support"` to `plugins` and configures the
same 11 commands as Pi: Pyrefly, Ruff, TypeScript, gopls, Rust, Lua, shell, JSON,
YAML, Taplo and clangd. Paths use `{env:HOME}`; V2 and the plugin both expand this.
The existing disabled Pyright entry and disabled Ruff/uv formatters are preserved.
No runtime dependency on Pi is introduced.

Config reload is automatic; `/reload` forces it. Server restart is unnecessary.
`opencode api get /api/plugin` should show `opencode-lsp-support` as active.

## Behavior

- `lsp_diagnostics({ path, timeoutMs? })` reads the current on-disk contents,
  sends didOpen/didChange and supported didSave notifications, then waits for a
  new push/pull report. It returns all diagnostic severities, not just errors.
  Default total budget: 20 seconds; caller budget: 100 ms–60 seconds.
- Automatic diagnostics are appended to successful `write`, `edit`, `patch` and
  `apply_patch` results. They appear in the model's tool result and diagnostic
  metadata, including warnings. Each mutation has a 15-second total diagnostic
  budget, checking changed files concurrently. Reads warm servers lazily.
- `lsp` retains upstream navigation: definitions, references, hover, symbols,
  implementations and call hierarchies. Coordinates are 1-based UTF-16.
- Deleted/moved-away documents are closed. Unloading disposes registrations
  and shuts down the plugin's language-server processes.
- `src/opencode_lsp_roots.ts` reproduces Pi's nearest-root markers for all 11 IDs.
  Per-server `rootMarkers` in plugin `options.lsp` can override these defaults.
  Standard top-level server entries remain valid OpenCode config.

## Freshness / limits

An unavailable server, unsupported extension, timeout, or absent report is
**UNCONFIRMED**, never a clean result. Every applicable server is accounted for,
so one successful server cannot conceal another server's failure. "0 diagnostics
returned" is a server snapshot, not a compiler/test pass.

Old cached reports are cleared before synchronization; older/different document
versions are rejected; pull `unchanged` without a previous result ID never reuses
cached diagnostics. A monotonic generation counter bounds other-file reports.
For unversioned push servers, a delayed response to an earlier change cannot be
proven current; output explicitly identifies that best-effort limitation.

Output caps: 30 diagnostics per file and 5 other-file reports. Use project lint,
typecheck and compiler commands for authoritative whole-project checks.
Shell/external edits do not trigger the mutation hook: call `lsp_diagnostics`
afterward. Model tools added by other plugins may use names this hook does not
recognize. An agent must still choose to act on diagnostic feedback.

The upstream config reader mirrors global/ancestor file discovery but is not
OpenCode's canonical merged config. Remote/admin-managed configuration and future
precedence changes may require adaptation. It honors project override entries;
review repositories before trusting their executable commands. Servers inherit
OpenCode's environment and OS privileges; project/symlink checks are not a
process sandbox. A failed server remains disabled until plugin reload.

## Local changes from upstream

- `local.ts` plus `src/opencode_lsp_diagnostics.ts`: shared runtime, explicit
  diagnostics tool, all-severity automatic feedback, bounded waits, safe failures.
  Explicit tools declare V2 output schemas and return strictly JSON output and
  metadata (no nested `undefined` fields).
- `src/opencode_lsp_roots.ts`: the user's Pi root defaults.
- `manager.ts`: per-server outcome accounting, cache invalidation, exact push
  versions, monotonic report generations, no stale pull-unchanged reuse.
- `config.ts`: UTF-8 BOM tolerance and optional plugin server `rootMarkers`.
- `client.ts`: Windows subprocesses use `windowsHide: true`.
- `diagnostics.ts`: recognizes 2.4.1's actual `metadata.files` patch contract
  (upstream only looked in structured `output`, which 2.4.1 leaves empty).
- `tool.ts`: navigation returns schema-backed structured output as well as text.
- Package entrypoint/test script and a narrow `.gitignore` unignore the required
  manifest while excluding `node_modules`.

## Verification

`npm test` runs the 33 upstream regression cases and local integration/sidebar cases.
Local tests use real installed Ruff and JSON language servers with disposable
fixtures: invalid -> automatic diagnostics -> explicit diagnostics -> corrected
-> explicit zero-diagnostic report. They also cover JSON symbols, symlink refusal,
server command/root parity, missing servers, unsupported extensions and a pull
server returning `unchanged` after a content change. Every test shuts down its
servers and removes its own temporary directory.

On 2026-11-28 the plugin hot-loaded as active on the existing OpenCode **2.4.1**
service (PID unchanged). No server restart or paid model call was used.

## Sidebar

`experimental.todo: true` restores OpenCode's native todo tool. The list is derived
from completed `todowrite` calls, including the session's revert boundary; no
second todo database is created.

The sidebar retains Context, then shows **MCP → LSP (when relevant) → Todo (when
present)**. The local TUI contribution renders the last two sections together;
`-opencode.sidebar.todo` suppresses the duplicate native presentation, not its
tool or state. Its explicit CLI entry makes presentation deterministic across
the connected server's default-location plugin discovery.

LSP rows come exclusively from this workspace's already-created runtime entries:
servers activated for files read, edited or generated. Reading status never starts
a server, and no list/count of all configured or installed LSPs is displayed.
Roots sharing a server name are grouped; failures take precedence over running
instances. Dots match native MCP colors: green running, yellow starting, red
failed, muted stopped. There is no status-count line or status-text column.
The status RPC is read-only and refreshes only while the sidebar is mounted.
Requests are bounded and cancelled on unmount/session-location changes.

Todo markers are green completed, yellow in-progress, muted pending and faint
cancelled; cancelled text is struck through. Wrapped text uses a hanging indent,
like the native list. Both sections collapse independently.

Verification included live terminal captures on OpenCode **2.4.1**, actual
`state.input.todos` messages, runtime RPC calls and lazy/failure/disposal tests.
Reference implementation:
[native v2.4.1 todo parsing](https://github.com/anomalyco/opencode/blob/v2.4.1/packages/tui/src/util/todo.ts).
Actual live `patch` responses appended JSON, Ruff and Pyrefly errors for
deliberately invalid fixtures and returned zero diagnostics after correction.
Actual direct `lsp_diagnostics` calls repeated both invalid and corrected cases;
direct `lsp` document-symbol queries succeeded for JSON and TypeScript. All live
fixtures were removed afterward.
