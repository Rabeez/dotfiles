---
name: data-visualization-storytelling
description: Frames analytical questions, selects appropriate chart types and layouts, and creates or reviews high-quality sequential data stories for reports, documents, presentations, notebooks, and interactive Plotly outputs. Use when deciding how to communicate trends, comparisons, distributions, relationships, composition, feasibility, counterfactuals, or mechanisms; when styling Matplotlib or Plotly; or when auditing charts for weak storytelling, misleading scales, clipping, overlap, annotation, legend, hover, and export problems. Do not use for decorative illustration, general UI styling, or data extraction without visualization.
license: MIT
metadata:
  version: "1.1.2"
  portability: "Agent Skills specification"
---

# Data visualization storytelling

Build charts as evidence in a sequence, not as isolated decorations. The default output should communicate the finding before the reader interacts with it.

## Load the relevant guidance

- For every task, read `references/chart-selection.md` and `references/visual-language.md`.
- For static PNG/SVG/PDF figures or document/report delivery, read `references/static-visuals.md`.
- For interactive Plotly figures, notebooks, or analytical apps, read `references/interactive-plotly.md`.
- Before delivery, read `references/review-checklist.md` and perform the checks.
- For a multi-chart analysis, copy and complete `assets/storyboard-template.md` before implementation.

Keep references one level deep. Do not read unrelated references.

## Non-negotiable principles

1. **Verify semantics before plotting.** Establish row grain, units, denominator, weighting, time window, category rules, and whether a field is a target, model estimate, forecast, or actual. Never infer a model failure from target-versus-actual data without confirming those meanings.
2. **Measurements precede claims.** Separate observation, supported mechanism, and hypothesis. Do not turn timing or correlation into causality.
3. **One chart, one question.** A chart may contain supporting context, but it must have one primary takeaway.
4. **A sequence must advance the argument.** Each chart should answer the question raised by the prior chart.
5. **The default view must tell the story.** Hover, zoom, filters, and animation may add detail; they must not contain the only evidence for the conclusion.
6. **Comparison needs a valid counterfactual.** Prefer same city/week/cohort, paired populations, pre/post with stable composition, or an explicit exclusion counterfactual.
7. **Visual inspection is mandatory.** Open the exported image or rendered interactive output. Code review alone cannot detect clipping, collisions, unreadable labels, or bad Z-order.
8. **Method captions are mandatory.** Every analytical chart needs a subtle gray caption at the bottom-left that states the data used and the material analytical choices needed to interpret it. Include grain/scope and, when applicable, weighting, aggregation, exclusions, bins, smoothing or regression method, uncertainty construction, sample size, and omitted categories. Keep it concise and visible without hover. Place it below the plot area but inside the figure/card canvas, reserve bottom margin from the caption's actual line count, and reject any render or export where the caption is clipped.

## Workflow

### 1. Write the metric contract

Before choosing a chart, record:

- audience and decision;
- observation grain and aggregation order;
- numerator, denominator, weighting, and units;
- category membership rules, including exclusions and negative markers;
- complete versus partial periods;
- source-of-truth fields;
- the exact comparison or counterfactual.

Use explicit category logic. Avoid loose substring classification when names contain positive and negative forms of the same token.

### 2. Write the one-sentence finding

Use this shape:

> `[metric] changed from [baseline] to [new level] in [period]; [comparison] shows [where it is concentrated]; [mechanism status].`

If the sentence is not defensible from the data, investigate before drawing.

### 3. Storyboard the sequence

A robust analytical sequence is:

1. **Observation:** What changed, and when?
2. **Decomposition:** Which population or component carries the change?
3. **Exposure:** Why did its fleet/business impact grow?
4. **Localization:** Where does it appear, and where does it not?
5. **Counterfactual:** What happens when the affected population is removed or paired with a valid control?
6. **Feasibility/mechanism:** What measured constraint or process produces the outcome?
7. **Action:** What should change, and what acceptance metric proves the fix?

Not every task needs seven charts. Merge adjacent steps when one view answers both questions. Do not number scenes inside chart titles; use document headings for navigation.

### 4. Select the visual from the communication job

Read `references/chart-selection.md` before deciding. Identify the primary job: change, comparison, distribution, relationship, composition, contribution, flow, geography, feasibility, mechanism, or exact lookup.

Choose the simplest form that makes the required visual relationship immediate. Decide deliberately:

- which values must share an axis;
- whether identity, pattern, or exact magnitude matters most;
- whether the reader needs a sequence, small multiples, or one integrated view;
- whether a counterfactual must be adjacent to the affected population;
- whether interactivity solves a real lookup/filter problem or merely adds complexity.

Do not default to a familiar library primitive before this decision. For broad non-technical audiences, prefer familiar lines, bars, grouped bars, and clear small multiples. Treat dumbbells and other specialized forms as occasional tools for one tightly defined comparison, not repeated defaults.

### 5. Apply the visual hierarchy

Use this order:

1. Primary title: the conclusion, not the topic.
2. Subtitle: evidence, scope, units, and caveat.
3. Optional horizontal legend with a short explanatory title.
4. Subplot titles.
5. Plot area.
6. Bottom-left method caption: data used, scope/grain, and material statistical or transformation choices.
7. Optional bottom-right source/status tag.

Leave enough space between layers. Never solve spacing by moving the title against the image edge. Check that the topmost glyph has visible padding. Reserve bottom margin for the method caption rather than squeezing it against the canvas edge. The caption must sit below axis titles/ticks, remain inside the exported canvas, and keep visible padding below its last line. Increase figure height or bottom margin when wrapping adds lines; never rely on clipping behavior or `bbox_inches="tight"` as the only safeguard.

The method caption is not a second conclusion. Use one to three short lines in muted gray, left-aligned. A useful structure is:

> `Data: [source/population, grain, window]. Method: [aggregation/weighting/model/binning/uncertainty]. Excludes/notes: [material omissions or partial-period rule].`

Omit clauses that do not apply, but never omit non-obvious statistical choices. Keep source/version/status metadata separate when a bottom-right tag is also needed.

### 6. Annotate only what changes interpretation

Annotate:

- the start and end of a regime or regression window;
- a benchmark or feasibility threshold;
- a selected series or endpoint;
- a discontinuity, artifact, or partial period;
- the terminal outcome of a process.

Rules:

- Every reference line or shaded span needs a short, subtle label.
- Do not use a dotted line when a labeled span already conveys the same interval.
- Put spans and reference bands below data (`zorder`/`layer="below"`).
- Annotation backgrounds are unnecessary when font color provides adequate contrast.
- Labels must not cover data marks, axis labels, or each other.
- Prefer one precise annotation over several decorative callouts.

### 7. Use comparison and emphasis deliberately

- Keep semantic colors stable across the sequence.
- Use strong color for the focal series and muted gray or low-opacity hues for context.
- For many lines, remove the legend if readers do not need cross-reference identity. Use deterministic varied colors only to separate overlapping paths.
- Highlight one or a few important lines; fade the rest.
- Direct-label the highlighted line near its endpoint when space allows.
- Do not encode critical meaning by color alone; reinforce it with position, label, line style, or shape.
- Render routine numeric data labels in neutral dark gray or black rather than inheriting the series color. Use white only inside dark marks.

### 8. Build a static and interactive delivery plan

**Static destination** (documents, slides, Slack, email): the exported image must be complete and legible at its embedded size. Use a native table for detailed values rather than forcing them into the figure. Render the method caption inside the exported canvas at bottom-left.

**Interactive destination** (notebooks, apps, shared HTML): preserve the same default story, then use hover and controls for detail. Do not add interaction merely because Plotly supports it. Keep the method caption persistently visible below the chart/card; update it when filters materially change the data or method.

When both are needed, create the interactive figure first only if its static export preserves the same hierarchy and annotations. Otherwise maintain a dedicated static layout.

### 9. Validate, render, inspect, revise

1. Recompute displayed values from source data.
2. Render at final dimensions.
3. Open every output image or page.
4. Inspect title padding, subplot spacing, legends, annotations, Z-order, axes, labels, and partial-period notation.
5. For PNG outputs, run the dependency-free preflight:

```bash
python scripts/chart_qa.py path/to/chart.png [more-charts.png]
```

Treat script warnings as prompts for visual review, not proof of failure.
6. Fix and rerender until all checks pass.

## Delivery contract

Deliver:

- the chart(s) or interactive artifact;
- the one-sentence finding;
- the visible bottom-left method caption;
- the metric contract or concise methodology;
- any material caveat;
- an action and acceptance criterion when the analysis is diagnostic.

Do not deliver a chart that has not been opened and visually inspected.
