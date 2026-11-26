# Visual language

## Contents

- Communication hierarchy
- Titles, subtitles, legends, and captions
- Color and emphasis
- Annotation grammar
- Axes, scales, and small multiples
- Tables and diagrams
- Common failures

## Communication hierarchy

A figure should be understandable in this order:

1. **Conclusion:** primary title.
2. **Evidence:** subtitle with key values, period, scope, or contrast.
3. **Encoding:** legend title and labels, if a legend is necessary.
4. **Structure:** subplot titles and axes.
5. **Detail:** marks, annotations, hover, and source tags.

Do not repeat the document section number or “Scene N” in the chart title. The document provides sequence; the figure provides the conclusion.

Use sentence case. Avoid title punctuation unless it improves meaning. Prefer concrete language:

- Good: `The fleet regression starts in W32 and persists through W42 MTD`
- Weak: `Fleet performance over time`

## Titles, subtitles, legends, and captions

### Primary title

- State the takeaway.
- Keep it to one line when possible.
- Place it consistently across figures.
- Preserve visible top padding; never position it at the image boundary.

### Subtitle

Use the subtitle for supporting evidence, not a second headline. Include only the most decision-relevant items:

- values and units;
- comparison population;
- time coverage;
- caveat such as partial/M﻿TD data;
- concise interpretation.

Avoid long methodological prose. Put methods in body text or a note.

### Legends

Use a legend only when readers must map visual encodings to series.

- Prefer a horizontal legend above the plot and below the title/subtitle.
- In multi-panel figures, place it above subplot titles with explicit spacing.
- Give it a short explanatory title when labels alone are ambiguous, such as `GMV-weighted spend`, `Population`, or `Fleet MAE`.
- Remove duplicated legends across panels.
- Do not use a legend for a single directly labeled highlight.
- For dozens of lines, hover or endpoint labels are usually better than a large legend.

### Method captions and source tags

Every analytical chart needs a persistent method caption in the bottom-left. Its job is to make the visible evidence interpretable without sending the reader to separate methodology prose.

Include the material items that apply:

- data source or population, observation grain, scope, and time window;
- aggregation order, denominator, weighting, normalization, or pooling;
- statistical/model choice such as regression scale, bin width, smoothing, estimator, or uncertainty construction;
- exclusions, omitted empty categories, partial-period handling, and effective sample size when consequential.

Use one to three short lines, left-aligned, in subtle neutral gray. Keep the font smaller than axis labels but legible at the final embedded size. Example:

> `10,000 independent samples, each scored once with fresh placebo arms.`<br>
> `Binned: 5 pp bins; totals pooled over draws and plotted at bin centres. Empty bins omitted.`<br>
> `Bands: ±2 SE (delta method).`

Do not repeat the conclusion, title, or obvious axis encodings. Do not hide the caption in hover. If filters change the population, window, weighting, or method, update the interactive caption with them.

A separate bottom-right, right-aligned source/status tag may be used for provenance metadata such as dataset/version, as-of timestamp, preliminary/partial status, or confidentiality. Keep both caption and tag visually subordinate and prevent them from colliding.

## Color and emphasis

Use color semantically and consistently across the complete sequence.

A practical default vocabulary:

- blue: target, baseline, or reference;
- red/orange: actual shortfall, risk, or failure;
- green: healthy comparison, recovery, or accepted outcome;
- purple: selected special population;
- amber: temporary deviation or warning;
- gray: context and de-emphasized series.

Adapt to project conventions. Maintain sufficient contrast and test color-blind readability.

### Focus-plus-context pattern

For many lines:

1. Render context lines in muted gray or low-opacity deterministic hues.
2. Render the focal line with higher saturation and width.
3. Add a direct endpoint label to the focal line.
4. Remove the legend unless individual context-series identity is required.
5. In interactive charts, expose context identity in hover.

Do not assign random colors on every render. If varied colors aid path separation, derive them deterministically from stable series keys.

## Annotation grammar

Annotations are part of the encoding, not decoration.

### Regime or regression window

Use a subtle background span with a direct label:

- short window: amber or neutral tint;
- persistent problem: muted red tint;
- recovery: muted green tint.

Place the span behind data. Use the exact same tint for the same semantic window in every chart and panel. Do not add a redundant boundary line unless the exact instant is analytically important. Do not stack translucent area fills over a regime span merely to emphasize the gap; the overlap creates unjustified extra shades. If a second filled encoding is essential, give it a distinct meaning and explain it.

### Reference threshold

Use a thin, subtle line and label it in place, for example:

- `1× = target equals ceiling`
- `Baseline median`
- `Policy threshold: 5%`

Choose annotation font color for contrast with the underlying mark. Avoid opaque boxes unless the plot is too dense for bare text.

### Data-value labels

Use a neutral near-black or dark gray for numeric labels by default, regardless of the line, marker, or bar color. Series-colored numbers reduce contrast and create unnecessary visual noise. Use white only when the value must sit inside a dark mark. Reserve semantic colors for warnings, residual callouts, regime labels, and other interpretive annotations.

### Event labels

Label only events that change interpretation. Position labels in unused plot space. Prefer short noun phrases plus date/week.

### Outcomes in diagrams

Process nodes and outcome nodes must look different. Use a terminal shape, stronger border, or distinct fill. Label the outcome explicitly:

- `OUTCOME — OK / ON TARGET`
- `OUTCOME — SYSTEMATIC UNDERSPEND`

## Axes, scales, and small multiples

- Use the same units and shared y-axis for panels meant to compare magnitude.
- If panels use independent scales, say so visibly.
- Start bars at zero.
- A nonzero line-chart baseline is acceptable when it reveals meaningful variation; do not exaggerate.
- Avoid dual axes unless the relationship cannot be communicated otherwise. Label both and explain the mapping.
- Keep date ticks sparse enough to read.
- Label partial periods as `W42 MTD`, `Q3 to date`, or equivalent.
- Use percentage points for differences between percentages; label them `pp`.

Use small multiples when series have different baselines, distributions, or units. Preserve ordering and scales where comparison matters.

## Tables and diagrams

### Tables

Use tables for exact values, IDs, long names, and operational lookup details. Use native document tables, not screenshots.

- Add clear headers.
- Fit columns to content where the platform supports it.
- Right-align numeric columns.
- Keep units in headers.
- Use bold sparingly for the comparison-defining values.

### Mechanism diagrams

Keep only the minimal causal chain necessary to understand the result. A useful diagnostic structure is:

`target basis → eligibility constraint → spendable population → outcome`

Show a healthy counterfactual on a parallel branch when it proves why the mechanism affects one population and not another. Avoid implementation detail unless it changes the diagnosis or action.

## Common failures

Reject or revise figures with any of these:

- topic title instead of finding title;
- duplicate title in both page and image;
- clipped title, subtitle, or endpoint label;
- legend overlapping title, subplot title, or plot;
- unlabeled reference line or span;
- line drawn above bars/labels when it belongs behind them;
- the same regression/event window rendered with different tints across panels;
- translucent area fills layered over a regime span without a separate necessary meaning;
- annotation box that hides data unnecessarily;
- numeric data labels inheriting line/marker colors instead of using neutral high-contrast text;
- independent axes used for a direct panel comparison without disclosure;
- category logic based on an ambiguous substring;
- target-versus-actual described as model error without confirming field semantics;
- excessive colors used as an identity system that no reader can decode;
- tiny text that becomes unreadable at embedded size;
- an interactive figure whose conclusion exists only in hover.
