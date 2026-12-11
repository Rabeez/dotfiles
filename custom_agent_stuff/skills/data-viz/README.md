# Data viz skill

Design and review charts in a Pixi- or uv-managed Python project. From that project, invoke `/skill:data-viz` in Pi or `$data-viz` in Codex. See [SKILL.md](SKILL.md) for behavior.

## Install

Copy or symlink the complete `data-viz/` directory into the target harness's skills location. Pi discovers `.agents/skills/` and `~/.agents/skills/`; other harnesses may use `.claude/skills/`, `.codex/skills/`, or `~/.config/opencode/skills/`.

To link this directory into Pi's global skills and OpenCode, run from here:

```sh
./scripts/sync_global_harnesses.sh
```

When upgrading from the old name, retire only the old install. Reload skill discovery after changing links.
