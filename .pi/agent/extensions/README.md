# Local Pi extensions

These extensions run in the Pi terminal host. They are not used by Pi Workbench's editor RPC. Deploy them with the [Pi setup script](../../../docs/maintenance.md#maintain-pi); reload for extension changes or restart when a native bridge changes. Keep session and permission state outside the tracked files.

## Conversation and handoffs

**By the Way** (`/btw`) runs a side question with the current conversation as context without making it a normal turn in the parent thread. **Prepare Handoff** writes a brief for a new conversation or saves it without leaving the current one. Follow the [shared handoff guide](../../../custom_agent_stuff/README.md#save-or-pass-on-a-research-handoff) for the command forms.

**Rex Resume** exposes the persisted Pi session ID to Rex so that a terminal action can reopen the conversation. It does not send the first message. The separate **Tmux Scout** integration makes agent state visible in the tmux path.

## Local safeguards

**Work Instructions** reads a local file based on checkout presence; see [what is loaded](../../../docs/agents.md#local-work-instructions). **Read Only** and **Security Guard** cover different boundaries: the former limits writes, while the latter guards selected actions with approval. These are local controls, not a sandbox for an untrusted project.

For presentation extensions see [Command Palette](../lib/command-palette/README.md), [Sidebar](../lib/sidebar/README.md), and [Visual Polish](../lib/visual-polish/README.md).
