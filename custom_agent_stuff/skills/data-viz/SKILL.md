---
name: data-viz
description: Design, build, refine, or review data charts and graphs, including static exports and interactive figures. Use for chart selection, visual encoding, labeling, layout, accessibility, and rendered-output QA. Not for report writing, decorative illustration, or general UI styling.
license: MIT
compatibility: Requires a Pixi- or uv-managed Python project for the Python workflow; also provides design and QA guidance for D3 in html-presentation.
metadata:
  version: "2.1.0"
---

# Data viz

## Preflight: managed Python project only

When `html-presentation` uses this skill as a design and QA reference for its D3 workflow, apply the chart guidance below without starting the Python workflow. The managed-project gate still applies when using Python libraries or this skill’s Python charting tools. For standalone use of `data-viz`, the managed-project gate is unchanged.

Before chart work in the Python workflow, look in the working directory and its project ancestors for a Pixi workspace (`pixi.toml` or `[tool.pixi.workspace]`/`[tool.pixi.project]` in `pyproject.toml`) or a uv project (`pyproject.toml` with `[project]` or `[tool.uv.workspace]`, plus a `uv.lock` or explicit uv config). Confirm the project is configured for Python and its manager is on PATH. A bare venv or unrelated manifest does not count. If there is no valid managed project, stop without writing, installing, or rendering. Reply: “Data viz requires a working Pixi or uv Python project. Open one and retry.”

Use the project's configured manager (`pixi run` or `uv run`; add missing dependencies with `pixi add` or `uv add`). Never install into system Python or create an ad hoc environment to bypass preflight.

**Make the chart do the explaining.** Give it one main question and make the marks that answer it easy to see. Give each panel a distinct job; align units, scales, ordering, and colors for comparisons. Use the [bundled chart layout recipes and worked example](references/chart-layouts.md) for inspiration offline. Borrow the layout, not the values or rendered marks: build the actual chart from source data with the project’s charting workflow. Don’t fetch gallery assets or use a hosted chart template renderer.

## Choose and verify the view

- **Change:** line for an ordered trend; bars for discrete period totals. Show missing periods as gaps and visibly mark partial ones.
- **Compare:** sorted horizontal bars (or meaningful natural order); paired dots for matched values; shared-scale small multiples for busy comparisons. Start bars at zero. Avoid dual axes; disclose log or independent panel scales.
- **Distribute:** show raw points for small samples, an ECDF or histogram for shape, or box plots for compact comparisons. Use common bins for comparable histograms.
- **Relate:** scatter; use opacity, faceting, or hexbin when marks overlap. Don't imply causation with a fit or a title.
- **Show shares:** use a 100% stacked bar for parts of a defined whole, or separate share lines when change in one part matters. Use a table if precise lookup is the real task.
- Verify what each mark represents, units, aggregation, denominators, weights, exclusions, and uncertainty as applicable. Check that compared groups or periods are comparable; label the limits if they aren't.

## Make it readable on its own

- Use a takeaway title if supported, or a clear topic or question for exploration. Add a subtitle only for context not already visible.
- Label units and explain symbols, thresholds, and spans. Put reference marks behind the data. Prefer direct labels when they fit. Emphasize focal marks and don't rely on color alone.
- Keep necessary context visible: a denominator by a bar, a partial period on the axis, or a short note for source, exclusions, or statistical choices. Don't duplicate information or force a caption.
- Make the default view work without hover or narration. Use hover for detail and controls for useful follow-ups. Update visible context when controls change it.

## Render and deliver

Recalculate displayed values and open the actual render at delivery size. Check legibility, contrast, scales, clipping, and collisions. Test relevant narrow widths, interaction states, and exports separately. Fix visual defects rather than explaining them away.

Deliver the chart with a brief handoff and any requested source. Flag material limits the chart cannot carry; don't add a report, storyboard, or separate methodology unless asked. See [rendering](references/rendering.md) for export details. [PNG preflight](scripts/chart_qa.py) is optional and does not replace visual inspection.
