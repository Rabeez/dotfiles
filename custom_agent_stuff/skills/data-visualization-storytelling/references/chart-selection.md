# Chart and layout selection

## Contents

- Start with the communication job
- Decision sequence
- Chart selection matrix
- Time-series and regression stories
- Comparison and counterfactual layouts
- Many-series decisions
- Operational and diagnostic stories
- Distribution, relationship, composition, and geography
- Tables, diagrams, and mixed layouts
- Static versus interactive choice
- Anti-patterns and replacements

## Start with the communication job

Do not begin with a library or chart type. Begin with what the reader must perceive.

Most analytical visualizations perform one or more of these jobs:

1. **Change:** show movement, trend, seasonality, or a regime shift over time.
2. **Comparison:** compare magnitude across categories, populations, scenarios, or periods.
3. **Distribution:** show spread, skew, outliers, or overlap.
4. **Relationship:** show association between two or more quantitative variables.
5. **Composition:** show how a total divides into parts and how that mix changes.
6. **Ranking/contribution:** show which entities drive a total or error.
7. **Flow/stages:** show movement through ordered states or a process.
8. **Geography:** show spatial pattern when location itself matters.
9. **Feasibility:** compare target with a hard or behavior-based ceiling and actual delivery.
10. **Mechanism:** explain the minimal chain that creates an observed outcome.
11. **Lookup/precision:** expose exact values, names, IDs, and operational details.

State the primary job in one phrase before selecting the visual.

## Decision sequence

Use this order:

### 1. Identify the main visual relationship

- position over time;
- position across categories;
- part-to-whole;
- value distribution;
- x/y relationship;
- ordered process;
- spatial location;
- target versus constraint.

### 2. Decide what must be compared directly

Items that readers must compare directly should share:

- one axis or a shared scale;
- consistent units;
- consistent color semantics;
- aligned ordering or time.

If a reader must mentally rescale panels, it is not a direct comparison.

### 3. Decide the required precision

- **Pattern first:** line, density, heatmap, small multiple.
- **Magnitude first:** bar, dot plot, lollipop, paired slope.
- **Exact value first:** table plus a small supporting chart.
- **Threshold first:** bullet chart, target/ceiling bars, or ratio-to-threshold chart.

### 4. Decide how much identity matters

- Few named series → legend or direct labels.
- Many context series → hover or muted context; no giant legend.
- Every entity must be compared → small multiples, ranked bars, or heatmap.

### 5. Decide whether interaction changes the best form

Interaction can replace lookup burden, not the core story. Keep the default view complete.

## Chart selection matrix

| Communication job | Preferred default | Useful alternatives | Avoid when |
|---|---|---|---|
| Trend over time | Line chart | step line, indexed line, small multiples | dates are sparse unordered events |
| Before/after | Grouped bars for a broad audience; slope chart when direction is primary | paired dots; dumbbell only for a small, deliberately selected set | more than a few periods matter |
| Category magnitude | Sorted horizontal bars | dot/lollipop chart | categories form a continuous time axis |
| Target versus actual over time | Two lines on one axis | difference panel, small multiples | units or scales differ materially |
| Temporary versus persistent issue | Side-by-side time panels with shared y-axis and labeled spans | one panel with direct labels | populations overlap so heavily that lines obscure each other |
| Contribution to total/error | Sorted bars or Pareto chart | waterfall | components are not additive |
| Part-to-whole at one time | 100% stacked bar | small pie/donut for 2–5 obvious parts | exact comparison matters or there are many parts |
| Composition over time | Stacked bars or stacked area | separate share lines | negative values or frequent order changes make layers unreadable |
| Distribution | Box/violin plus raw points | histogram, ECDF, ridgeline | sample size is too small for smooth density |
| Relationship | Scatter | hexbin, bubble, faceted scatter | overplotting is severe without aggregation |
| Entity × time pattern | Heatmap | small-multiple lines | exact values or individual paths are primary |
| Many time-series context | Highlighted line + muted context | small multiples, interactive hover | every series must be individually decoded in static form |
| Geographic pattern | Choropleth or proportional-symbol map | ranked regional bars | geography does not change interpretation |
| Ordered stages | Funnel only for true sequential attrition | Sankey/alluvial for flows, bars for stage counts | stages are not ordered or populations differ between stages |
| Operational feasibility | Target vs hard ceiling vs behavior ceiling vs actual | ratio-to-ceiling bars, bullet charts | values are not in compatible units |
| Mechanism | Minimal flow with parallel healthy counterfactual | annotated equation, causal diagram | implementation detail overwhelms the decision |
| Exact IDs/names | Native table | searchable interactive table | a chart would merely reproduce exact text |

## Time-series and regression stories

### Overall change

Use one line per directly comparable measure. Mark the onset with a labeled background span when the affected period has duration.

Use a line rather than bars when continuity and trajectory matter. Use weekly/monthly bars when discrete period totals are the message.

### Target versus actual

Use two lines with stable semantics, for example target blue and actual red. Put both on the same y-axis.

If the question is the gap rather than the levels, add a compact difference panel below or annotate the gap. Do not replace the original levels unless readers no longer need them.

### Temporary versus persistent regression

Use side-by-side panels with shared y-axis:

- left: comparison population with a short labeled span;
- right: affected population with a span continuing through the current period.

This layout makes duration and magnitude comparable. Background spans should render below lines. Do not add redundant dotted onset lines.

### Baseline and partial periods

Show the pre-change baseline visibly. Label the current partial period as MTD/QTD/YTD. Do not connect an incomplete period as if it were complete without the label.

### Seasonality

Use multi-year aligned lines, seasonal subseries, or indexed comparisons. Avoid interpreting a recurring seasonal move as a regime change.

## Comparison and counterfactual layouts

### Direct category comparison

Use sorted horizontal bars when labels are long. Use dot plots when the zero baseline is not analytically meaningful and compact comparison matters.

### Paired comparison

For broad, non-technical audiences, default to grouped bars when values are absolute and zero is meaningful. Use a slope chart when direction of change is the main message and there are few entities. Use paired dots when compact comparison matters but zero does not.

Treat dumbbell charts as a specialized form, not a default. Use one only when:

- there are very few categories;
- the single gap between two states is the entire message;
- category labels remain easy to scan;
- the audience is comfortable decoding endpoints and connectors;
- a grouped bar or slope chart would materially obscure the comparison.

Do not repeat dumbbells across a report. If one dumbbell is used for a high-value comparison, prefer familiar bars, lines, tables, or small multiples elsewhere.

### Same population, different condition

Use shared-axis small multiples or a paired plot. Keep category order identical.

### Exclusion counterfactual

Overlay observed and counterfactual lines when the question is “how much remains if this population is removed?” Use distinct line styles and state exactly what was excluded.

### Matched healthy counterfactual

When diagnosing one population, pair it with the closest healthy population:

- same city and week;
- same cohort/methodology;
- same product/configuration except for the suspected eligibility rule;
- same metric and denominator.

Show the measured operational dimensions that differ, not only the final outcome.

### Pre/post comparison

Use pre/post only when population composition remains comparable. If composition changes, use cohort-aligned, fixed-weight, or matched comparisons.

## Many-series decisions

Ask whether identity, distribution, or one focal path is the purpose.

### One focal series

Use focus-plus-context:

- focal line in strong semantic color and thicker stroke;
- context lines muted or low-opacity;
- direct endpoint label on the focal line;
- no legend unless readers need named context.

### All identities matter

Use small multiples when the set is manageable. Use interactive hover for larger sets. Use a heatmap when the pattern across entity and time matters more than path shape.

### Distribution of paths matters

Use quantile bands, median plus range, or density rather than drawing hundreds of lines.

### Color assignment

Use a stable hash or fixed qualitative palette. Do not choose new random colors on each render. Duplicate colors are acceptable for context if identity comes from hover and the purpose is legibility, not categorical encoding.

## Operational and diagnostic stories

### Target feasibility

Use compatible units and show progressively stronger constraints:

1. configured target;
2. absolute hard ceiling;
3. behavior/ASP-adjusted ceiling;
4. actual delivery.

Useful layouts:

- grouped bars in original units;
- target ÷ ceiling multiples with a labeled `1×` line;
- bullet charts for compact repeated comparisons.

Always define the ceiling formula. A hard ceiling and a historical-behavior estimate are not interchangeable.

### Multi-dimensional infeasibility

When several dimensions jointly prove infeasibility, use a compact sequence of aligned panels:

1. eligible population or GMV share;
2. target relative to feasible ceiling;
3. actual relative to target;
4. matched healthy counterfactual.

Keep the population colors consistent across all panels.

### Mechanism visualization

Reduce the mechanism to the smallest explanatory chain, such as:

`target population → eligibility → spendable population → outcome`

Use a parallel healthy branch to answer “why this population and not the others?” Make outcome nodes visually distinct from process nodes and label them `OK`, `SYSTEMATIC UNDERSPEND`, or equivalent.

Avoid internal model/training/serving details unless they change the fix.

### Residuals

After explaining the main mechanism, show residuals separately. Do not let a small unexplained residual invalidate a mechanism that explains the dominant measured effect; state its size and owner.

## Distribution, relationship, composition, and geography

### Distribution

- Histogram: shape and frequency; bins affect perception.
- ECDF: precise distribution comparison without bins.
- Box plot: compact robust summary; add raw points for small samples.
- Violin: distribution shape; avoid when sample size is small.
- Ridgeline: many ordered distributions; avoid when exact comparison matters.

### Relationship

Use scatter for association. Add a fitted line only when the relationship is part of the question. Show uncertainty where relevant. Facet by a confounder instead of encoding too many variables in color/size.

Do not imply causation from a fitted line.

### Composition

Use stacked bars for discrete periods and stacked area for smooth continuous composition. Keep layer order stable. If one component is the focus, consider separate share lines or a highlighted layer.

Use pie/donut only for a small, stable set of parts summing to 100% where approximate share is enough. Prefer bars for precise comparison.

### Geography

Use a map only when spatial adjacency, clustering, or location explains the result. If the task is simply ranking regions, use bars. Normalize rates appropriately; avoid mapping raw counts when exposure differs.

## Tables, diagrams, and mixed layouts

Use a table when exact lookup is the task. Use content-fitted columns and native text so readers can search/copy IDs.

Use a chart plus table when the chart communicates the pattern and the table supports operations. Do not force long campaign names or identifiers into annotations.

Use diagrams for mechanisms, not for numerical comparisons. Use terminal nodes that are visually distinct from process nodes.

A dashboard-style multi-panel figure is appropriate when every panel answers a different dimension of one claim and uses consistent semantic colors. It is not appropriate as a substitute for a sequence when the reader needs a guided argument.

## Static versus interactive choice

### Prefer static when

- the destination is a document, slide, message, or email;
- the audience needs one agreed interpretation;
- reproducible export and archival matter;
- there are few meaningful follow-up paths.

### Prefer interactive when

- readers need entity lookup or filtering;
- there are many context series;
- zoom materially improves time-series inspection;
- linked selection or drill-down answers expected follow-ups.

### Use both when

- an interactive analysis must also be published;
- a notebook/app needs a stable executive export;
- the static summary links to deeper interactive exploration.

The static and interactive forms should use the same metric contract, semantic colors, and conclusion.

## Anti-patterns and replacements

| Anti-pattern | Better choice |
|---|---|
| Giant legend for dozens of lines | Hover identity, direct focal label, small multiples, or heatmap |
| Dual axis for unrelated units | Separate aligned panels |
| Unlabeled shaded region | Direct subtle span label |
| Dotted line plus span for the same event | Keep the span only |
| Random colors changing every run | Deterministic palette/hash |
| Pie with many slices | Sorted bars |
| 3D bars/pies | Flat position/length encodings |
| Dashboard grid with no reading order | Sequential story or numbered document sections |
| Exact IDs squeezed into chart | Native fit-to-content table |
| Dumbbells repeated across several views | Grouped bars, slope chart, standard dot plot, or small multiples |
| Process diagram full of implementation detail | Minimal causal chain plus healthy branch |
| Independent panel scales for magnitude comparison | Shared axis |
| Text explaining a visual defect | Fix the visual hierarchy or encoding |
