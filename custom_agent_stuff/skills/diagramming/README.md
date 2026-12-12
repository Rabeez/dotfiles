# Diagramming

Draw and review diagrams that explain relationships, from a conceptual journey or framework to architecture and state transitions. Start with [SKILL.md](SKILL.md), the [layout taxonomy](references/conceptual-layouts.md), or the [editable SVG atlas](assets/concept-layouts.svg).

**Dependencies:** A browser for review. Graphviz (`dot` on `PATH`) and Python 3 are only needed for the DOT render and QA workflow. References and templates are available offline.

**QA:** Inspect the actual render at its intended size. Run the DOT checker for Graphviz exports. Fix defects in editable source, rerender, and recheck.

**Inspiration:** SVGDiagram’s template gallery informed the taxonomy. The bundled SVG is an original layout atlas, not a copy of its template library. No external gallery or service is needed.
