# Pi sidebar, lifecycle, and toasts

Use `/sidebar` for the keyboard equivalent of clicking section headings. To update provider quota in Context without interrupting the agent, open the command palette and select **Refresh usage**. The responsive footer must be enabled to relay the quota status to the sidebar.

Completed todos stay visible until replaced or cleared. Disconnected LSPs stay visible with a warning; configured MCP servers without a live snapshot are unverified, not disconnected. The sidebar does not poll while idle. To refresh previously tracked files after editing outside Pi, collapse and reopen **Modified Files** or start the next turn.

## Follow status to its source

```text
Native MCP/LSP lifecycle -> versioned events -> sidebar state -> rows
                                             `-> toast observer -> queue
```

- [Extension](../../extensions/sidebar.ts): session state and native scrollable compositor. It reserves a transcript scrollbar column and gives the prompt its own selection region, so dragging in the prompt copies no sidebar text.
- [State](state.ts) and [rendering](rendering.ts): section order, visibility, width-safe rows, and explicit heading hit targets. Never infer hit targets from rendered strings.
- [Event contracts](../contracts/events.ts): the sidebar seeds MCP/LSP status at startup, then listens for changes. Requesting a snapshot does not connect, ping, restart, or otherwise change a server.

| Section | What it reports |
|---|---|
| Performance | Current-request pruning savings (not repeatedly accumulated), tokens/cache, and speed. Pruning stays out of the footer. |
| MCP | Connected/ready versus configured counts, from the live bridge. |
| LSP | Initialized connections; show roots when server names repeat. |
| Context | Quota windows and session cost, not rolling dollar totals. |
| Modified Files | Dirty Git paths reported by successful `edit`, `write`, or `apply_patch` calls on this branch. Shell and subagent changes without a file-tool result on this branch are not inferred from Git snapshots. |

## Patch contracts

- [LSP](../../../../scripts/lib/patch_pi_lsp.py) reports after initialization/configuration and reports transport close or process exit once. Diagnostic close/reopen isn't disconnect; guard replacement and shutdown events.
- [MCP](../../../../scripts/lib/patch_pi_mcp.py) supplies read-only lifecycle status to the SDK and the active CLI bundle. It doesn't implement the connector, register `/mcp`, or take ownership of `mcp_servers_change`. Publish only name/state/enabled/tool count/resource support, not credentials, environment, URLs, arguments, auth challenges, or errors.
- [pi-quotas](../../../../scripts/lib/patch_pi_quotas.py) adds a cache-bypassing request to the existing quota updater. Manual and automatic refreshes use the same status; don't add a second quota client.
- The patches verify reviewed sources, are idempotent, and are reapplied by setup. Don't guess health from process names or registered tools. A connected server may have no tools; stale tools can outlive a connection. See [Pi recovery](../../../../docs/maintenance.md#troubleshoot-a-pi-upgrade) after upgrading.

## Toast contracts

[`extensions/toasts.ts`](../../extensions/toasts.ts) uses pi-toast@1.1.1's public renderer; its upstream extension is disabled with `extensions: []` to avoid focus capture and a model-callable toast tool. Use `/toast message` or `toast:show`.

- [Dispatcher](../toasts/dispatcher.ts) bounds and coalesces the queue, strips controls, resolves live theme/icons, and uses non-capturing overlays. Keep the rounded pi-toast shape without adding emoji/icon prefixes to it. Teardown closes the overlay and guards late callbacks; upstream animation timers may finish but cannot redraw it.
- [Observer](../toasts/observer.ts) deduplicates real MCP/LSP transitions, context at 75%+, quota at 90% used or explicitly blocked, a single notice when Codex falls back to credits, and successful session-search startup sync. Periodic session refreshes stay silent. Unknown samples don't rearm; known recovery does. Quota and startup sync use responsive footer data, with attributed quota before display rounding. Don't fetch quota or read credentials here.
- Keep pi-quotas’ own warnings off in [quotas.json](../../extensions/quotas.json); they bypass the credit check and duplicate local alerts. Don't toast routine tool calls, pruning operations, or agent completion. Preserve native diagnostics and errors.
