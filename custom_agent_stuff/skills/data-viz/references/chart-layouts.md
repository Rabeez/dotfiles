# Offline chart layout recipes

Use these local examples to select and compose a chart. SVGDiagram’s chart templates inspired the patterns; the [runnable annotated-line specimen](../assets/annotated-line.html) is original, uses fictional data, and opens directly in a browser without a server or downloads. For work in a project, use its configured chart renderer and actual source data. Never edit the specimen’s generated mark positions to fit new values.

| Question | Borrow this layout | Recalculate and verify |
| --- | --- | --- |
| What happened around a change? | **Annotated line:** Place small numbered pins on the exact observations and put note cards in a dedicated gutter. Direct-label useful endpoints. | Use true time distances on a date axis and leave missing periods blank. Verify each event–observation join; proximity on the chart doesn’t establish cause. |
| How does a subject compare with peers? | **Benchmark rows:** Draw a neutral peer range and median, then a distinct dot for the subject. Use a stronger band for quartiles only if available. | Verify cohort, dates, range and quantile definition. Label units and row scales. If scales differ, do not compare lengths across rows. |
| Did actuals meet the target? | **Bullet rows:** Put actual bars over quiet background bands and mark targets with distinct ticks. | Use a common zero baseline for comparable bars and use real target and band boundaries. Keep room for results beyond target. |
| What changed for each entity? | **Dumbbells:** Connect paired dots on one axis, distinguish endpoints by shape or direct labels, and sort by a meaningful value or change. | Verify pairing, units, direction, and missing endpoints. Thin connectors show pairs, not intervening measurements. |
| How do group distributions differ? | **Aligned box plots:** Use a common scale, direct-label groups, and highlight only the focal row. Add raw dots for small samples when useful. | State the whisker and outlier rules and confirm the computed summaries. Don’t substitute a min–max span for an IQR. |
| How many units fit or remain? | **Countable units:** Use repeated, identical pictograms or cells once per whole unit, grouped with aligned boundaries. | Declare the unit per symbol and show the total. Don’t resize icons by value or round away a meaningful remainder. Prefer conventional marks for precise comparisons. |
| Is the point qualitative rather than measured? | **Illustrated metaphor:** A squeezed object, staggered containers, or a missing puzzle piece can appear next to a chart. | If viewers would read the object’s size, fill, or angle as data, calculate it from that data on a legible scale or use a separate, clearly labeled illustration. |

## Run the annotated-line specimen

Open `assets/annotated-line.html` locally. Its inline `rows` and `events` feed the axes, marks, and notes. Change one value and reload: its point and the corresponding callout value should both update. A `null` observation breaks the line and an event without a matching finite observation is not plotted. The example is for a nonnegative metric at evenly spaced months; for irregular observations use a real date scale. This browser-only specimen demonstrates the design; it does not replace the managed-project preflight for production charts.
