# HTML presentation

Build or review browser-based slide decks with a clear storyline and a consistent visual system. See [SKILL.md](SKILL.md).

**Dependencies:** The `data-viz`, `diagramming`, and `illustrations` skills, plus Playwright MCP and system Python 3 for local browser QA. Chart production uses D3; diagrams use local SVG or Graphviz as appropriate.

**QA:** Inspect rendered slides and test navigation, interactions, print, and offline behavior. For a new deck or substantial redesign, one read-only subagent cold-reads the prose while the main thread checks the visuals, integrates feedback, and reruns affected checks.
