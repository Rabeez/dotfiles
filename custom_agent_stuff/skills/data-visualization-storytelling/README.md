# Data visualization storytelling skill

A portable [Agent Skills](https://agentskills.io/) package for analytical chart design, sequential storytelling, static Matplotlib delivery, interactive Plotly delivery, and rendered-output QA.

## Install

Copy or symlink the complete `data-visualization-storytelling/` directory into the skills location used by the target harness. Common locations include:

- Agent Skills / Pi: `.agents/skills/` or `~/.agents/skills/`
- Claude Code: `.claude/skills/`
- Codex: `.codex/skills/`

`DATA_VISUALIZATION_STORYTELLING.md` is the descriptive canonical document. The `SKILL.md` symlink is retained because Agent Skills-compatible harnesses require that discovery filename. The directory name and the frontmatter `name` must remain identical.

When this directory is the canonical source, create or repair the OpenCode and Pi global symlinks with:

```bash
scripts/sync_global_harnesses.sh
```

## Invoke

Allow the harness to route automatically from the description, or explicitly request the skill using the harness's skill invocation syntax. Examples include:

- Pi: `/skill:data-visualization-storytelling`
- Codex: `$data-visualization-storytelling`

## Package contents

- `DATA_VISUALIZATION_STORYTELLING.md`: canonical workflow and routing instructions
- `SKILL.md`: required Agent Skills discovery symlink
- `references/chart-selection.md`: communication-intent, chart-type, and layout decision framework
- `references/visual-language.md`: cross-medium visual language
- `references/static-visuals.md`: Matplotlib/static export patterns
- `references/interactive-plotly.md`: Plotly and interactive patterns
- `references/review-checklist.md`: final rendered-output rubric
- `assets/storyboard-template.md`: reusable multi-chart planning template
- `scripts/chart_qa.py`: dependency-free PNG dimension/edge preflight
- `scripts/sync_global_harnesses.sh`: symlink the canonical directory into OpenCode and Pi global locations
- `evals/evals.json`: representative behavior scenarios

The script is intentionally heuristic. Always visually inspect rendered output.
