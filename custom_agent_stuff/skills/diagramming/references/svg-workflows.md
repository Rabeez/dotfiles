# Local SVG and template workflows

- **Adapt a template.** Open the [local atlas](../assets/concept-layouts.svg). Copy the relevant named group and required styles/markers to a new `.svg`, reset the `viewBox` to the new content, and replace the example text, connections, and boundaries. Check that its reading order and number of slots actually fit. If they don’t, use the recipe rather than cramming the source into fixed slots.
- **Author a local SVG.** Sketch first with labels at their intended size, then place boundaries and connectors. Keep logical groups, a deliberate `viewBox`, real text, and inline styles/definitions. Give the SVG a useful title and description or equivalent alt text in the host. Keep fonts, icons, and other dependencies local; prefer a readable system font.
- **Translate the layout to DOT when it helps.** Group with clusters, align with ranks, use one edge meaning per style, and label cross-links. A hub, tree, cycle, or nested system map often maps cleanly. Switch to SVG when spatial alignment or fixed geometry starts fighting the graph layout. See [Graphviz notes](graphviz.md).

## Review the actual export

Open it at the intended embed size and background. Read it left to right or along its marked path without explanation. Trace each edge, test the longest label in its actual slot, and verify the difference between arrow, leader, and boundary. Check that all important distinctions survive without color and that type and lines still read when scaled. If the SVG is inline, scope IDs and their references to avoid collisions with other images. Correct the editable source, not a generated export. Supply SVG or a required raster and keep the original local source.
