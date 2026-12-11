---
name: diagramming
description: "Create, revise, or review Graphviz diagrams for documentation: process and data flows, architecture, dependencies, sequences, states, and simple entity relationships. Use for layout, visual conventions, concise labels, and rendered review; not statistical charts."
license: MIT
compatibility: Requires Graphviz (dot on PATH).
---

# Diagramming

First run `command -v dot >/dev/null 2>&1`. If it fails, stop before editing or rendering and reply only: `Graphviz (dot) was not found on PATH.` Don't install it or switch renderers.

## Give the structure a job

Show the path, boundary, dependency, or change the reader came to understand. Follow nearby diagrams' conventions and keep terms, shapes, and line meanings consistent across the suite.

- **Process or data flow:** Use rounded boxes for steps, diamonds for real decisions, and directed arrows. Label decisions on their outgoing edges (`Yes` / `No`, or the actual conditions). Name moving data on the edge only if it matters. Use a cylinder only for an actual persistent store if that distinction helps.
- **Architecture or dependency:** Group real boundaries or related components, not each box. Decide what an arrow means (“calls”, “depends on”, “publishes to”) and keep that direction consistent. Use a plain line for a genuinely undirected relationship or annotation.
- **Sequence:** Put participants across the top and time downward. Use quiet vertical lifelines and one horizontal message arrow per row. Use dashed returns if useful; omit routine acknowledgments unless the ordering matters.
- **State or entity relationship:** Use short state names and put transition triggers on arrows. For entities, label relationships and show cardinality only where it answers a question. Borrow UML notation sparingly; don't mix symbol systems without a reason.

## Lay out the reading path

Start top to bottom for short flows, and left to right for larger flows on wide pages. Let the subject override that default (time still goes down in a sequence diagram). Keep the main path straight, align peers, give branches room, and route back edges away from it. Judge width at the actual embed size, not just when zoomed in.

For a massive flow, prefer a small overview linked to phase diagrams. If one continuous diagram is essential, fold a long, mostly linear path into numbered alternating rows: start top left, turn down at the right edge, return left, turn down, then continue right. Make turns obvious with aligned connectors and arrowheads. Don't fold a tangled network.

## Style and labels

Use readable dark text, modest corner rounding, pale fills, and one accent for the focal path or entry point. A rounded dashed outline with a lightly tinted, optionally translucent fill works for a conceptual group; use a quiet solid outline for a real phase or boundary unless the suite uses another convention. Don't rely on color alone or reuse a line style for unrelated meanings in one diagram.

Use short action phrases for steps and short nouns for objects. Name what differs; don't narrate every arrow. Put caveats and instructions in the surrounding docs. Prefer direct labels over a legend; add a small key using the actual marks only for recurring distinctions readers can't infer. Use descriptive alt text and a short handoff, not a second explanation of the diagram.

## Render and check

Render the `.dot` source, then run [diagram QA](scripts/diagram_qa.py) on the PNG or SVG at its intended embed width (and a narrow width if relevant). Investigate warnings instead of lowering the thresholds to pass. Open the actual export: trace the flow and look for crossings, detached labels, crunched arrows, clipping, weak contrast, and unreadable text. Fix issues and rerun both checks. Keep editable source beside the export. See [Graphviz notes](references/graphviz.md) for commands.
