# Pi transcript presentation

Change display behavior here, not in stored messages, tool results, or model context. [The extension](../../extensions/visual-polish.ts) wires small modules to Pi's renderers.

```text
Pi renderers -> transcript / tools / reasoning / code
               -> summaries, frames, and theme roles
Pi status    -> working indicator / footer
```

| Change | Start here |
|---|---|
| Colors and disclosure glyphs | [colors.ts](colors.ts), [disclosure.ts](disclosure.ts), [panels.ts](panels.ts) |
| Tool summaries and diffs | [tools.ts](tools.ts), [tool-summary.ts](tool-summary.ts), [diff-colors.ts](diff-colors.ts), [collapsible.ts](collapsible.ts) |
| Diagnostic counts and toggles | [diagnostics.ts](diagnostics.ts) |
| Markdown, user frames, code | [transcript.ts](transcript.ts), [user-messages.ts](user-messages.ts), [code-rendering.ts](code-rendering.ts) |
| Reasoning frames and preference | [reasoning.ts](reasoning.ts), [reasoning-display.ts](reasoning-display.ts) |
| Activity, quota, and responsive footer | [activity.ts](activity.ts), [provider-usage.ts](provider-usage.ts), [usage-colors.ts](usage-colors.ts), [footer.ts](footer.ts) |
| Queued messages and jump to latest | [ui-hooks.ts](ui-hooks.ts) |

## Preserve these behavior contracts

- **Tool details:** compact by default; expand to all available details. Pi owns expansion state and keyboard shortcuts. The header toggles the card, and the labeled bottom border collapses it. Details, nested controls, selection, and scrolling must not collapse the surrounding card. Keep native rich renderers; use file or command syntax, structured data highlighting, or Markdown when a flat-text payload identifies that format. Custom diagnostics don't have native tool MouseRegions, so keep their local toggle through invalidation and global expansion. Preserve native blank lines, freshness/truncation notices, and diagnostic provenance. Truncated counts are lower bounds; unavailable diagnostics aren't clean. Todo always collapses to `Todo list updated`, regardless of sidebar.
- **Reasoning:** display-only and non-clickable. Full (default) uses the always-expanded framed view; Minimized counts nonempty provider items within each contiguous run, not deltas/tokens. Don't merge across tool or assistant-message boundaries, or invent a frame when there is no reasoning. The palette, `/reasoning-display`, and native Ctrl+T share the global `reasoningDisplay` preference. They work while busy and never change reasoning effort, signatures, or history.
- **Theme:** use semantic roles and live Mocha/Latte colors; don't cache RGB. Mauve is the heading accent; Blue marks interactive labels. Inherit the chat background, resolve panel/user/selection backgrounds from the theme, and keep borders quiet. Reserve status and diff colors for their meaning. Use Nerd Font/text glyphs rather than emoji UI.
- **Status:** sidebar quota colors mirror context pressure: warning at 40% left, error at 25% left or when blocked. The footer warns at 80% quota used and errors at 90% or when blocked. For Codex, it reports free quota until a window runs out, then shows the usable credit balance even in compact mode. A credit spend cap doesn't block free quota. Unknown values stay muted. The quota adapter doesn't fetch quota or read credentials. Keep pruning in sidebar Performance, session-sync completion in toasts, and footer separators consistent (no trailing role cap).

## Compatibility and checks

Use public tool/message/Markdown renderer APIs where available. Pi 1.6 lacks public normal-user, code-block, and reasoning renderer registration; keep those hooks narrow, idempotent, and reversible. Get user/assistant constructors from public SDK exports. Reasoning reuses native slots without their per-item MouseRegions; user frames retain OSC133 markers and native child routing. The stable TUI proxy doesn't forward function identity or `delete`; restore the jump pill via symbol ownership and assignment, and normalize legacy caps on reload.

From `.pi/agent`:

```sh
npm run typecheck
npm test
```

Tests exercise native mouse routing, layout widths, stored payloads, branch restoration, themes, and thresholds. Reload Pi after changes; use normal setup to deploy tracked source files one by one. See [sidebar status and bridges](../sidebar/README.md) for lifecycle and toast contracts.
