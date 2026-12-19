# Coding agents

[Contents](../README.md) · [Terminal workflow](terminal.md) · [Update Pi](maintenance.md#maintain-pi)

## Use Pi in the terminal

Run `pi` from the project directory. `Ctrl+P` opens the command palette. Search for actions such as **Favorite models**, **Browse skills**, **Open Subagent Fleet**, or **Open Watcher Fleet**. The first fleet shows delegated tasks and their output. The second shows watches and polls; opening the view does not interrupt them.

![Pi's command palette showing the searchable actions and their categories](assets/agents/pi-palette.png)

Use the sidebar to check session context and modified files. Review changes in Git before committing. In Rex, the local resume hook associates the pane with the persisted Pi session ID. Resuming opens the conversation again; the hook does not send a prompt.

See [Pi configuration](../.pi/agent/README.md) for the design or [maintenance](maintenance.md#maintain-pi) for install, sign-in, and troubleshooting. [Shared agent configuration](../custom_agent_stuff/README.md) explains how common skills and manifests are adapted for different hosts. OpenCode has separate settings; it does not share Pi session state.

## Review proposed edits in Neovim

Pi Workbench is a Neovim plugin for questions, diagnostic fixes, and proposed edits. Use Neovim with the local plugin deployed and sign into Pi first. Workbench runs Pi through RPC; it does not reuse the terminal TUI's extensions.

| Step | Key or command |
| --- | --- |
| Ask about the selection or continue the project thread | `<leader>aq` |
| Propose a fix for the diagnostic under the cursor | `<leader>af` or `:PiFix` |
| Open the result | `<leader>av` or `:PiView` |
| Review a diff | `ga` applies, `gr` rejects, `r` asks for a revision |
| Continue the project thread in Rex | `<leader>ap` or `:PiPromote`; this is a one-way handoff |

![Pi Workbench Review popup showing a proposed one-line change and the apply, reject, and revise keys](assets/agents/workbench-review.png)

The leader is `Space`. See [Pi Workbench](../.config/nvim/local/pi-workbench/README.md) for prompt context, model settings, and other commands.

## Local work instructions

This is a file-presence check, not a work-mode toggle. When Pi starts or reloads inside `~/dotfiles`, `~/dotfiles_WORK`, or one of their subdirectories, the extension looks for `INSTRUCTIONS_FOR_WORK.md` at the root of that checkout. Each checkout is checked separately.

| File state | What happens |
| --- | --- |
| Absent | No work instructions are added, and no new notice is shown. |
| Readable | Pi adds the contents to its system prompt and shows a **Work instructions loaded** notice in the interactive transcript. |
| Unreadable or a broken symlink | Pi reports the read error and does not load the file. |

Run `/reload` after a change. The file is ignored by Git. Keep it local and do not put credentials in it. The notice contains status, not the rules themselves; Pi still sends the instructions as model context. This behavior belongs to the [Pi extension](../.pi/agent/extensions/work-instructions.ts), not to the editor RPC, shell, or other agents.
