# OpenCode configuration

OpenCode is a separate terminal agent, not a front end to the Pi session. Shared instructions and language-tool settings carry over where they make sense; session state and the way the UI presents work stay host-specific. Rex and tmux integration use the host's own lifecycle instead of trying to share Pi state.

The transparent Catppuccin theme lets the terminal supply the backdrop. The local [LSP integration](lsp-support/LOCAL.md) adds diagnostics and sidebar status so feedback is visible without pushing it into every message. [Handoffs](prepare-handoff/README.md) move context as a Markdown brief, not as a live session shared with another agent.

[Coding agents](../../docs/agents.md) · [Shared agent configuration](../../custom_agent_stuff/README.md)
