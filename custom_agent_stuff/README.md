# Custom agent stuff

Single source of truth for custom instructions shared across agent harnesses.

- `skills/` contains portable Agent Skills directories.
- Pi discovers shared skills through `~/.agents/skills/` symlinks.
- OpenCode discovers shared skills through `~/.config/opencode/skills/` symlinks.
- Project-local overrides may symlink here when a repository needs the same skill without a fork.

Edit files here in `dotfiles/custom_agent_stuff`, not through duplicated harness-specific copies.
