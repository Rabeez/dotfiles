# Browser and prose QA

## Render with Playwright MCP

Stage only the deck and its intended assets. Keep captures outside the served directory. Start system Python’s loopback server from a terminal or managed background process; record how to stop it. Use a free port and replace the example path:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory /absolute/path/to/staged-deck
```

Open `http://127.0.0.1:8765/deck.html` (use the actual filename) in **Playwright MCP**. Do not install a separate Playwright. If the browser cannot reach the server, report the limitation instead of binding publicly or claiming visual verification. Wait for fonts, images, and chart marks. Inspect console errors and failed requests.

| Check | What to verify |
| --- | --- |
| **Rendered slides** | Capture and open one screenshot per slide at the target presentation size (start at 1280 × 720) and a narrow reading size (start at 390 × 844). Navigate in the actual delivery mode; capture content below the fold if an active slide scrolls. Review a deck-wide contact sheet where useful, then inspect actual-size images. Check headline-to-exhibit fit, focal point, alignment, readable labels, contrast, cropping, source credits, and legible narrow layouts. Run the applicable chart, diagram, and illustration QA before accepting the combined render. |
| **Chart footprint** | At presentation size, check the marks and axis against the vertical space available after the headline and footer. If a shallow chart leaves a large empty band, give the plot more height and re-space rows, bars, or panels so the evidence is easier to read. Don’t enlarge an empty SVG or add decoration to fill space. Keep whitespace that directs attention; recheck smaller screens and print for overflow or clipped labels. |
| **Shell** | Step through the single-slide view: exactly one visible slide, arrows and buttons agree, counter and deep links stay in sync, and boundaries don’t wrap. Test fullscreen entry, hidden fullscreen button, Escape/browser exit, visible focus, resize, and reduced motion. |
| **Interactive exhibits** | Exercise the visible target itself, including chart marks and diagram nodes when interactive. Compare pointer, keyboard, and touch behavior; check visible focus, accessible name/state, stable layout, and that the right datum or node controls the right detail. A selection remains after pointer leave or blur; a tooltip can dismiss without moving slides. Capture the default and alternate states of consequential exhibits. |
| **Print and offline** | Emulate print, export a PDF through MCP Chromium if supported, and check page count and content. Check static equivalents for essential interactive details. Block external requests and open the final file directly where supported; verify charts and images still render. State any checks you couldn’t complete. |

Fix problems, recapture affected states, and recheck the entire deck after changing shared styles. A clean automated report or screenshot path is not a visual pass. Stop the server and remove scratch captures after review unless the user asked to inspect them or keep the preview running.

## Cold-read the prose

Give one independent read-only reviewer the audience, delivery mode, desired action, and the exact audience-facing prose in slide order, including relevant captions, labels, and values. Don’t send your intended storyline or proposed rewrites. Ask the reviewer to state the takeaway, what the audience should do next where applicable, and the evidence they recall; then flag slide-specific breaks, unsupported claims, or confusing terms. Verify material findings in the main thread. Rerun the cold read if the argument changes materially. If independent review is unavailable, do a self-review and disclose the limit.
