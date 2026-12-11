# Rendering and interaction

## Static figures (including Matplotlib)

- Size the figure for its destination. Judge the plot area's aspect ratio, not just the canvas: a tall, narrow line chart exaggerates slopes; too shallow hides variation. Prefer SVG/PDF where supported and PNG when required. Simplify or make space rather than shrinking text.
- Keep the title, legend, panels, axes, and any note from competing. Reserve margins for figure-level text and direct labels; give notes padding below the axes and keep them legible. `layout="constrained"` helps with axes, but check manually placed `fig.text` and annotations.
- For layout debugging, draw the figure and compare `artist.get_window_extent(fig.canvas.get_renderer())` with `fig.bbox`. Check collisions as well as bounds. `bbox_inches="tight"` changes the exported dimensions and does not fix overlap; omit it if dimensions must be exact.
- Open the saved image against its intended background. For [PNG preflight](../scripts/chart_qa.py), pass `--min-width` and `--min-height` for the destination; edge warnings are hints, not a verdict.

## Interactive figures (including Plotly)

- Use nearest-mark hover (`closest`) for scatter or sparse marks; use `x unified` for series sharing time coordinates. Show useful identity, value, and unit; suppress redundant tooltips (`<extra></extra>` in Plotly).
- For many series, highlight and direct-label the few that matter, with muted context. Keep keys and ordering stable. Use filters or zoom only if they serve a real lookup or comparison.
- Keep scope, units, and material caveats visible. Resize the plot height as needed at narrow widths and shorten or wrap title/note text. A note in the chart card's normal flow can wrap better than an annotation. Update visible text when filters change its meaning.
- In Plotly, set reference shapes to `layer="below"` and use matched axes for comparable panels. Check the default view, narrow layout, and affected filters or legend states in the rendered page. If exporting through Kaleido, open and check the export separately; browser margins and fonts may differ.
