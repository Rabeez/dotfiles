# Visualization review checklist

Use this checklist on the rendered artifact, not only the code.

## 1. Evidence and semantics

- [ ] Row grain and aggregation order are documented.
- [ ] Numerator, denominator, weighting, and units are correct.
- [ ] Target, estimate, forecast, and actual fields are not conflated.
- [ ] Percentage differences are labeled in percentage points where appropriate.
- [ ] Category logic handles negative/exclusion markers and is not based on an ambiguous substring.
- [ ] Partial periods are visibly labeled MTD/QTD/YTD/to date.
- [ ] Claims do not exceed the evidence.
- [ ] Mechanisms are distinguished from hypotheses.

## 2. Story sequence

- [ ] The first view establishes what changed and when.
- [ ] Subsequent views decompose, localize, or explain rather than repeat.
- [ ] A valid control or counterfactual is shown when making a diagnostic claim.
- [ ] The operational mechanism is expressed in measured quantities.
- [ ] The final action has a measurable acceptance criterion.
- [ ] Every chart earns its place in the sequence.
- [ ] Specialized forms such as dumbbells are used sparingly and only when simpler familiar charts communicate less clearly.

## 3. Titles and text hierarchy

- [ ] Primary title states the conclusion.
- [ ] Subtitle states supporting evidence, scope, units, or caveat.
- [ ] No scene numbering appears in image titles.
- [ ] Page title is not duplicated as an H1 in the body.
- [ ] Legend has a short explanatory title when useful.
- [ ] Legend is horizontal and placed in its own band between title/subtitle and subplot titles when that hierarchy is used.
- [ ] Figure-level legends are not duplicated inside individual panels.
- [ ] A subtle gray method caption is visible at bottom-left and states the data/scope plus every material analytical choice.
- [ ] Caption covers applicable weighting, aggregation, exclusions, bins/model/statistical method, uncertainty, sample size, and partial-period handling without repeating the conclusion.
- [ ] Optional provenance/version/status tag is separate at bottom-right and does not collide with the method caption.
- [ ] All terms are consistent across charts and prose.

## 4. Axes and comparison

- [ ] Comparative panels use shared axes where magnitude is compared.
- [ ] Bars start at zero.
- [ ] Independent scales are disclosed.
- [ ] Date ticks are readable and not overcrowded.
- [ ] Units appear once in the clearest location.
- [ ] Axis ranges leave room for endpoint labels and annotations.

## 5. Color and emphasis

- [ ] Semantic colors are stable across the full sequence.
- [ ] Focal series is visually dominant.
- [ ] Context series is muted but still readable.
- [ ] Critical meaning is not encoded by color alone.
- [ ] Palette is readable for common color-vision deficiencies.
- [ ] Many-series colors are deterministic across renders.
- [ ] Numeric point/bar labels use neutral dark text, or white only when placed inside a dark mark.

## 6. Annotations and reference marks

- [ ] Every reference line has a short direct label.
- [ ] Every reference span has a short direct label.
- [ ] No redundant line duplicates a shaded span.
- [ ] Spans and reference marks render below data.
- [ ] The same semantic window uses the exact same tint across every chart and panel.
- [ ] No translucent area fill is stacked over a regime span unless it encodes a separate necessary quantity.
- [ ] Annotation text does not cover marks, ticks, or other text.
- [ ] Annotation backgrounds are absent unless necessary for contrast.
- [ ] Annotation font color is readable against underlying marks.
- [ ] Process outcomes are visually distinct from process steps.

## 7. Layout and clipping

- [ ] Title has visible top padding and is not clipped.
- [ ] Subtitle, legend, and subplot titles do not overlap.
- [ ] Endpoint labels and right-side annotations are inside the canvas.
- [ ] Axis labels and ticks are not clipped.
- [ ] Data labels remain legible at final embedded size.
- [ ] Whitespace is intentional and balanced.
- [ ] Z-order is correct: spans/grid → context → focal marks → labels.
- [ ] Bottom-left method caption sits below the plot but inside the figure/card canvas, has margin derived from its wrapped line count, and keeps visible padding below the last line.
- [ ] Caption bounding box was checked in the rendered/exported artifact; no glyph touches or crosses the canvas boundary.

## 8. Static delivery

- [ ] Every exported image was opened and visually inspected.
- [ ] PNG/SVG/PDF dimensions match the destination.
- [ ] Font rendering works in the export environment.
- [ ] Figure remains understandable without hover.
- [ ] Native tables are used for long IDs and exact values.
- [ ] Destination tables are fitted to content or use content-derived widths.
- [ ] Alt text or adjacent prose states the main finding.

## 9. Interactive delivery

- [ ] Default view tells the complete main story.
- [ ] Hover mode matches the task (`x unified`, `closest`, or rare `y unified`).
- [ ] Hover template is concise and unit-aware.
- [ ] No essential evidence exists only in hover.
- [ ] Controls answer real follow-up questions.
- [ ] Legend is removed when hover/direct labels are better.
- [ ] Zoom/filter state does not create a misleading default.
- [ ] Static fallback preserves the same conclusion.
- [ ] Method caption is persistent rather than hover-only and updates when controls change its stated data or method.
- [ ] Responsive resizing and static export preserve the full caption without clipping or overlap.

## 10. Final challenge

Ask:

1. What should a reader conclude in five seconds?
2. Which visible measurement proves it?
3. What alternative explanation does the counterfactual rule out?
4. Is any visual element redundant or unlabeled?
5. Would the conclusion remain clear if the reader never hovered or read the surrounding prose?

Revise until all five answers are immediate and defensible.
