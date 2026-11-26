# Interactive Plotly visuals

## Contents

- Default-view contract
- Titles, subtitles, and spacing
- Persistent method caption
- Hover strategy
- Legends and direct labels
- Many-series pattern
- Reference spans and annotations
- Interaction choices
- Static-export parity

## Default-view contract

The figure must communicate the main conclusion before hover or interaction. Use interactivity to answer follow-up questions:

- exact value;
- series identity;
- date or cohort detail;
- filter or zoom;
- comparison across aligned time points.

Do not hide the key evidence exclusively in tooltips.

## Titles, subtitles, and spacing

Plotly supports a useful HTML subset. A portable pattern is:

```python
fig.update_layout(
    title=dict(
        text=(
            "<b>The fleet regression starts in W32</b>"
            "<br><sup>All other campaigns re-align in W34; mature-B+ remains below target through W42 MTD.</sup>"
        ),
        x=0.01,
        xanchor="left",
        y=0.965,
        yanchor="top",
    ),
    margin=dict(t=150, r=40, b=80, l=70),
)
```

Keep visible padding above the title. Render and inspect because fonts and Kaleido versions differ.

When a horizontal legend is needed, put it between the primary title/subtitle and subplot titles:

```python
fig.update_layout(
    legend=dict(
        orientation="h",
        title=dict(text="GMV-weighted spend"),
        x=0.5,
        xanchor="center",
        y=1.14,
        yanchor="bottom",
    )
)
```

Reserve enough top margin. If there is no legend, tighten the margin rather than leaving an empty band.

## Persistent method caption

Keep a subtle gray data/method caption visible at the bottom-left without hover. Place it below the axes but inside the layout canvas. For exported or standalone Plotly figures, derive bottom margin from the caption's line count and reserve it explicitly:

```python
caption_text = (
    "Data: campaign-city-week rows, W20–W42 MTD; positive GMV only.<br>"
    "Method: GMV-weighted mean; 95% CI from cluster bootstrap (city, 2,000 draws)."
)
caption_lines = caption_text.count("<br>") + 1

fig.add_annotation(
    x=0,
    y=-0.22,
    xref="paper",
    yref="paper",
    xanchor="left",
    yanchor="top",
    align="left",
    showarrow=False,
    text=caption_text,
    font=dict(size=10, color="#7b8794"),
)
existing_bottom = fig.layout.margin.b or 0
fig.update_layout(margin=dict(b=max(existing_bottom, 78 + 18 * caption_lines)))
```

For Dash or another analytical app, prefer a persistent caption component immediately below the graph and inside the same card when that avoids responsive clipping. Give the caption normal document flow rather than absolute positioning, keep card padding below it, and allow wrapping at narrow widths. The caption must update whenever a filter changes its stated population, date window, sample size, weighting, exclusions, or method. Do not place methodology only in a tooltip or info icon.

Keep it concise: one to three lines. Put provenance/version/status in a separate bottom-right tag when needed. Test both browser resize and Kaleido export: a browser-visible annotation can still be clipped from PNG/SVG if the layout margin is too small. Open the exported artifact and reject it if any caption glyph touches or crosses the canvas boundary.

## Hover strategy

Choose hover behavior based on the analytical question.

### `x unified`

Use for aligned time series where the reader compares several values at one date/week.

```python
fig.update_layout(hovermode="x unified")
```

### `closest`

Use for scatter plots, sparse points, maps, and charts where the nearest mark is the natural target.

```python
fig.update_layout(hovermode="closest")
```

### `y unified`

Use rarely, primarily for horizontal comparisons sharing meaningful y categories.

### Hover templates

Keep tooltips concise and unit-aware:

```python
trace.update(
    hovertemplate=(
        "<b>%{fullData.name}</b><br>"
        "Week: %{x}<br>"
        "Spend: %{y:.2f} pp"
        "<extra></extra>"
    )
)
```

Use `customdata` for IDs, cohort names, or denominators. Do not repeat fields already visible on axes.

## Legends and direct labels

Use a legend when readers need a stable key. Otherwise prefer:

- direct endpoint label;
- subtitle that names the compared series;
- hover identity;
- small multiples.

Direct-label a focal line:

```python
fig.add_annotation(
    x=last_x,
    y=last_y,
    text="Selected market",
    showarrow=False,
    xanchor="left",
    xshift=8,
    font=dict(color="#c44536", size=12),
)
fig.update_xaxes(range=[min_x, extended_max_x])
```

Expand the range so the label is not clipped.

## Many-series pattern

When there are many lines and the legend is not intended for cross-reference:

1. Assign stable, deterministic colors or muted gray to context lines.
2. Use low opacity and thin strokes for context.
3. Use one strong semantic color and thicker stroke for the focal line.
4. Remove the legend.
5. Put identity and exact values in hover.
6. Add a right-edge label only to the focal line or a very small selected set.

```python
for name, group in frame.groupby("series"):
    focus = name == selected
    fig.add_trace(
        go.Scatter(
            x=group["date"],
            y=group["value"],
            name=name,
            mode="lines",
            line=dict(
                color="#c44536" if focus else "rgba(120,132,145,0.26)",
                width=3 if focus else 1,
            ),
            showlegend=False,
            hovertemplate=(
                f"<b>{name}</b><br>%{{x|%Y-%m-%d}}<br>%{{y:.2f}}"
                "<extra></extra>"
            ),
        )
    )
```

If context-line identity matters, retain faint deterministic hues and rely on hover. Do not use a different random palette on each render.

## Reference spans and annotations

Put background spans below data and label them directly:

```python
fig.add_vrect(
    x0="W32",
    x1="W42 MTD",
    fillcolor="#c44536",
    opacity=0.07,
    line_width=0,
    layer="below",
)
fig.add_annotation(
    x="W37",
    y=label_y,
    text="Regression window<br>W32–W42 MTD",
    showarrow=False,
    font=dict(size=10, color="#8f3126"),
)
```

Do not add a boundary line when the span is sufficient. If the annotation sits over a dark mark, change font color; avoid adding a box unless necessary.

For a threshold:

```python
fig.add_hline(y=1, line_dash="dash", line_color="#777")
fig.add_annotation(
    x=label_x,
    y=1,
    text="1× = target equals ceiling",
    showarrow=False,
    yshift=12,
    font=dict(size=9, color="#fff" if over_dark_bar else "#555"),
)
```

Every reference line must have a visible explanation.

## Comparative panels

Use a shared y-axis for direct magnitude comparisons:

```python
fig = make_subplots(rows=1, cols=2, shared_yaxes=True)
```

Keep the same semantic colors and trace ordering. If a panel needs a different scale, make that separation explicit in its title or annotation.

## Interaction choices

Add only controls that answer a real follow-up question:

- range slider for long time series;
- filter for region/entity/population;
- compare mode for a small selected set;
- selection for linked detail views;
- facet or dropdown when small multiples would be too large.

Avoid animation for precise comparisons. Avoid controls whose initial state obscures the overall conclusion.

## Accessibility

- Ensure important differences survive grayscale.
- Use labels, line style, or marker shape in addition to color.
- Keep hover reachable and concise.
- Provide adjacent text or alt text with the main finding.
- Avoid tiny hover targets and very thin focal lines.

## Static-export parity

Interactive figures often end up in documents. Export with Kaleido and inspect separately:

```python
fig.write_image("chart.png", width=1400, height=650, scale=2)
```

Check:

- title and legend positions after export;
- annotations and endpoint labels;
- fonts available to the renderer;
- axis ranges without browser responsiveness;
- no hover-only evidence;
- bottom-left method caption remains visible, accurate, and unclipped;
- embedded-size readability.

Do not assume a browser-perfect figure produces a good PNG.
