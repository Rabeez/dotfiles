# Pi roles and model routing

Follow the [global delegation policy](../../AGENTS.md) to decide when to delegate. Keep the task bounded and name the verification expected. [Role definitions](roles.ts) describe what each role needs, not which model it runs.

| Role | Use for |
|---|---|
| `delegate` | Generic work or scheduled checks on the active parent model |
| `scout` | Codebase reconnaissance |
| `researcher` | Sourced research |
| `worker` | An approved implementation slice |
| `reviewer` | Independent review |
| `oracle` | A consequential second opinion with fresh or bounded context |

```text
Role requirements -> settings defaults + deployed overrides
                    -> active model catalog -> child run
```

Defaults live in the [settings template](../../settings.template.json), overrides in deployed `settings.json`, and palette choices in [favorites](../command-palette/favorite-models.ts). Verify runtime availability and context before a large fork. Don't silently truncate context or swap models; API limits, prices, and subscription quotas aren't interchangeable. Resumed sessions may restore an older selection. Reload settings or select explicitly; restart Pi for native MCP changes.

## See what a child was assigned

Expand the subagent tool card to see [assignments](../visual-polish/subagent-assignments.ts). Scripted workflows show a launch plan only if one was supplied, then use individual child information as it becomes available. In Fleet, select a child to see its pinned **Task** preview. Fleet uses the live authored task when available and retained descriptions or session names otherwise. It does not recover redacted prompts from transcripts.
