---
name: diagramming
description: >-
  Create, revise, or review conceptual and technical diagrams: concept maps,
  frameworks, journeys, comparisons, timelines, layers, architecture, flows,
  states, and dependencies. Choose layouts by relationship and render with a
  suitable SVG template, local SVG, or Graphviz. Not for statistical charts or
  scene illustration.
license: MIT
compatibility: Self-contained offline references and SVG templates. Browser for rendered review; Graphviz and Python 3 only for the DOT workflow and its QA.
---

# Diagramming

Show one relationship the reader needs to understand. A diagram uses position, grouping, labels, or connectors to explain a model. Use `illustrations` when recognizable scenes, poses, objects, or physical geometry carry the explanation; use `data-viz` when lengths, positions, angles, or areas encode measured or computed values. In a hybrid, design the diagram’s structure here and use the other skill for its part.

1. **State the takeaway and model the relationships.** Identify what is ordered, grouped, nested, compared, or connected. Say what each arrow, boundary, axis, gap, or size means. Mark uncertain or planned elements without implying observed fact.
2. **Choose the visual layout before the renderer.** Use the [conceptual layout taxonomy](references/conceptual-layouts.md) and the [bundled editable SVG layout atlas](assets/concept-layouts.svg). For important or ambiguous diagrams, compare two layouts and choose the one that makes the main relationship easiest to read at delivery size. The references and templates are local; don’t fetch inspiration or use a hosted template renderer.
3. **Pick the renderer for this diagram.** Adapt a bundled SVG template if its structure fits. Author local SVG for exact spatial or metaphorical layout, aligned panels, or custom annotation. Use Graphviz when connectivity, ranking, or routing is the hard part: trees, dependency maps, branching flows, states, or system boundaries. The same concept can work in more than one renderer. Honor a requested format and established project conventions; check `command -v dot` only if using DOT. See [SVG and template workflows](references/svg-workflows.md) or [Graphviz notes](references/graphviz.md).
4. **Design the reading path.** Align peers, group real boundaries, reserve room for long labels, and keep branches and return paths away from the focal path. Use a restrained accent, concise direct labels, and cues other than color. Use short action phrases for steps and nouns for objects. If a large diagram is unreadable at its target width, split it into an overview and detail views rather than shrinking it.
5. **Render, check, and hand off.** Open the actual export at its delivery size and a narrow width if relevant. Follow the reading path, trace connections, and check that direction, overlap, spacing, and relative sizes imply only what the source supports. Check label fit, arrowheads, clipping, contrast, and the host background. For DOT, also run [diagram QA](scripts/diagram_qa.py) against the export; for SVG, follow the [SVG checks](references/svg-workflows.md#review-the-actual-export). Fix defects in the source and rerender. Keep editable source next to the export and supply meaningful alt text.

## Technical relationships

- **Process or data flow:** Steps are usually boxes; reserve diamonds for real decisions and label outgoing conditions. Label what moves only when it matters. Use cylinders only when distinguishing persistent storage helps.
- **Architecture or dependency:** Group real boundaries. Define edge direction (calls, depends on, publishes to) and label changes of meaning. Use plain lines for genuinely undirected associations. Start short flows top to bottom and wider flows left to right unless the material suggests a better reading order.
- **Sequence:** Put participants across the top and time downward. Draw one message per row with quiet lifelines. Use dashed returns when useful; omit acknowledgments unless their order matters.
- **State or entity relationships:** Name states and label transition triggers. Name entity relationships and show cardinality when it answers a question. Use formal notation consistently, not as decoration.
