# Static analytical visuals

## Contents

- Design for the destination
- Matplotlib hierarchy pattern
- Time-window and reference annotations
- Multi-panel spacing
- Export and visual QA
- Document, slide, and message delivery

## Design for the destination

Static figures must be complete without hover or narration. Determine the final embedded width before sizing text.

Typical starting points:

- document/report wide chart: 12–14 × 5–7 inches;
- presentation 16:9 chart region: 12–14 × 5.5–7 inches;
- Slack/email image: at least 1200 px wide;
- dense small multiple: increase height rather than shrinking labels.

Prefer SVG/PDF for vector-capable destinations and PNG for Confluence, Google Docs, Slack, and email compatibility. Use 160–220 DPI for normal report PNGs; use more only when the destination preserves it.

## Matplotlib hierarchy pattern

Matplotlib has no dedicated subtitle/caption primitive across all supported versions. Use figure-level text and reserve explicit space. Put the caption below the axes but inside the figure canvas; measure its rendered extent when possible and expand the bottom margin until the entire text plus padding fits.

```python
import matplotlib.pyplot as plt

fig, ax = plt.subplots(figsize=(13, 6.2))
caption_lines = 2
caption_bottom = 0.025
caption_band = 0.075 + 0.032 * caption_lines
fig.subplots_adjust(top=0.76, bottom=max(0.23, caption_band), left=0.08, right=0.98)

fig.suptitle(
    "The regression starts in W32 and persists",
    x=0.08,
    y=0.97,
    ha="left",
    va="top",
    fontsize=16,
    fontweight="semibold",
)
fig.text(
    0.08,
    0.915,
    "Fleet MAE rises from 0.8 pp in W31 to 3.7 pp in W33; W42 is MTD.",
    ha="left",
    va="top",
    fontsize=10.5,
    color="#52606d",
)

# Required bottom-left data/method caption.
caption_artist = fig.text(
    0.08,
    caption_bottom,
    (
        "Data: weekly campaign-city rows, W20–W42 MTD; mature campaigns only.\n"
        "Method: GMV-weighted means; gaps are percentage points; incomplete W42 retained."
    ),
    ha="left",
    va="bottom",
    fontsize=8.5,
    color="#7b8794",
    linespacing=1.25,
)

# Optional separate bottom-right provenance/status tag.
fig.text(
    0.98,
    0.025,
    "Source: campaign_weekly_v3 · preliminary",
    ha="right",
    va="bottom",
    fontsize=8.5,
    color="#7b8794",
)
```

Do not place the title at `y=1.0`; font ascenders can clip. Do not rely on `bbox_inches="tight"` to repair an already clipped title or caption. Reserve bottom margin from the caption's actual wrapped line count and visually confirm that it does not collide with x-axis labels or the optional source tag. After drawing, inspect the caption bounding box against the figure bounds:

```python
fig.canvas.draw()
renderer = fig.canvas.get_renderer()
caption_bbox = caption_artist.get_window_extent(renderer=renderer)
figure_bbox = fig.bbox
assert caption_bbox.x0 >= figure_bbox.x0
assert caption_bbox.y0 >= figure_bbox.y0
assert caption_bbox.x1 <= figure_bbox.x1
```

Keep the `Text` artist returned by `fig.text(...)` as `caption_artist`. If this assertion fails, increase figure height/bottom margin or shorten the caption; do not shrink it below a readable size.

## Time-window and reference annotations

### Labeled span below data

```python
start, end = regression_start, regression_end
ax.axvspan(start, end, color="#c44536", alpha=0.08, zorder=0)
ax.text(
    label_x,
    label_y,
    "Regression window\nW32–W42 MTD",
    color="#8f3126",
    fontsize=9,
    ha="center",
    va="center",
    zorder=4,
)
```

Use the exact same span color for the same event window across the full report. Do not layer an area fill over the span unless it encodes a separately necessary quantity. Do not also add dotted boundary lines unless they represent a different event.

### Labeled threshold

```python
ax.axhline(1.0, color="#7b8794", lw=1, ls="--", zorder=0)
ax.text(
    x_label,
    1.0,
    "1× = target equals ceiling",
    color="#ffffff" if label_over_dark_bar else "#52606d",
    fontsize=8.5,
    va="bottom",
)
```

### Z-order defaults

A useful order is:

1. spans/grids: `zorder=0`;
2. context marks: `zorder=1–2`;
3. focal marks: `zorder=3`;
4. labels/annotations: `zorder=4–5`.

Reference marks should not cut through bars, points, or labels.

## Multi-panel spacing

Use a shared axis for magnitude comparisons:

```python
fig, axes = plt.subplots(1, 2, figsize=(13, 5.8), sharey=True)
```

Keep a deliberate vertical stack:

1. title/subtitle;
2. horizontal legend, when needed;
3. subplot titles;
4. plots.

For a figure-level legend:

```python
handles, labels = axes[0].get_legend_handles_labels()
legend = fig.legend(
    handles,
    labels,
    title="GMV-weighted spend",
    loc="upper center",
    bbox_to_anchor=(0.5, 0.855),
    ncol=len(labels),
    frameon=False,
)
```

Visually inspect the actual render. `tight_layout()` and `constrained_layout=True` do not understand every combination of figure text, legends, and manually positioned annotations.

## Numeric data labels

Render point and bar values in a neutral high-contrast color such as `#344054` or `#222222`; do not inherit the series color. Use white only for labels placed inside dark marks. Keep semantic red/green/amber for interpretation, not routine values.

```python
DATA_LABEL = "#344054"
ax.text(x, y + offset, f"{value:.1f}", color=DATA_LABEL, ha="center")
```

## Direct line labels

When one line matters and many provide context:

```python
for key, group in data.groupby("series"):
    is_focus = key == focus_key
    ax.plot(
        group["x"],
        group["y"],
        color="#c44536" if is_focus else "#9aa5b1",
        alpha=1.0 if is_focus else 0.22,
        lw=2.6 if is_focus else 0.9,
    )

last = data[data["series"] == focus_key].sort_values("x").iloc[-1]
ax.annotate(
    focus_label,
    (last["x"], last["y"]),
    xytext=(6, 0),
    textcoords="offset points",
    ha="left",
    va="center",
    color="#c44536",
    fontweight="semibold",
)
```

Expand the right x-limit or figure margin so endpoint labels are not clipped.

## Export and visual QA

```python
fig.savefig(
    output_path,
    dpi=180,
    facecolor="white",
    bbox_inches="tight",
    pad_inches=0.18,
)
```

Then open the resulting file and check:

- title and endpoint labels have padding;
- subtitle does not collide with legend;
- legend does not collide with subplot titles;
- annotations remain legible at document width;
- reference spans stay behind marks;
- axis labels and tick labels are not cut off;
- no unintentional transparency against dark document backgrounds;
- the bottom-left method caption is legible and accurately describes the rendered data and statistical choices;
- every caption line is inside the canvas with visible padding below the last line in PNG, SVG, and PDF exports.

Use `scripts/chart_qa.py` as a preflight, not as a replacement for viewing the image.

## Document, slide, and message delivery

- Let the destination document own section numbering; do not put `Scene 4` in the image title.
- Avoid duplicating the page title as an H1 inside the body.
- Use native destination tables for exact values and long IDs.
- Set tables to fit content or explicit content-derived column widths.
- Test the image at its embedded width, not only full-screen.
- Keep alt text or a one-sentence text finding near the image for accessibility and skim readers.
