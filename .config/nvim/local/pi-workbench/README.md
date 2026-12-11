# Pi Workbench

Ask Pi questions, fix diagnostics, and review proposed edits without leaving Neovim.

## Set up

Use Neovim 0.11+ and an authenticated [Pi CLI](https://docs.pi.dev/) (RPC tested with 1.6.1). Put this directory on `runtimepath` and call `require("pi_workbench").setup({})`. The dotfiles' [Lazy spec](../../lua/plugins/ai.lua) also adds the mappings in [Features](#features). Standalone setup registers the `:Pi…` commands without global mappings. Run `:checkhealth pi_workbench` to troubleshoot or `:PiCheck` to recheck after signing in.

For file attachments, use `rg`, or `fd`/`fdfind` with [Snacks](https://github.com/folke/snacks.nvim). Snacks adds previews to history and source pickers; without it they use `vim.ui.select`. Lualine, which-key, and a Nerd Font are optional. Rex is needed only for handoff.

## Fix a diagnostic

1. Jump to the diagnostic with `]d` or `[d`, then press `<leader>af` (`:PiFix`). If diagnostics overlap at the cursor, choose one.
2. Describe how you want it fixed, then submit. Pi receives the full diagnostic message, severity, source and code when available, file and range, and the current buffer text on the affected lines plus up to five lines on either side. This includes unsaved changes. Attach other context only if needed.
3. Open the diff with `<leader>av`. Apply with `ga`, reject with `gr`, or refine the instruction with `r`. Only the diagnostic's affected lines can change. For a wider edit, select that code and use `<leader>ae` instead. After applying, check whether the diagnostic clears or rerun its checker.

Applying is one undo step and never writes the file to disk. If the target changed, the proposal is read-only.

## Send a prompt

- **Attach context:** `@` for files, `gb` for a project buffer, `gd` for project diagnostics, or `ge` to preview a symbol, cursor-line diagnostic, or saved-file Git hunk. Press Enter to attach a preview; Ctrl-D removes the last attachment.
- **Send or cancel:** Ctrl-S or Normal-mode Enter submits; Escape then `q` cancels.
- **Use an answer:** `y` copies, `i` shows the submitted payload, and `f` follows up. One-shot follow-ups carry the prior question, answer, and selection up to the context limit. Project follow-ups stay on the same thread. Attach files again if needed.

## Data and model settings

- Editor turns use Pi RPC with tools, extensions, MCP, and automatic project context disabled. Edits and locations are validated JSON, not executable commands. Outside diagnostic fixes, only the prompt, captured selection, and explicit attachments are sent.
- `stdpath("state")/pi-workbench` stores private worktree metadata, drafts, and the editor-local model override. Existing installations keep using `stdpath("state")/agent-workbench` so their history, thread locks, and overrides remain intact. Project transcripts live with Pi.
- Diagnostic fixes record `diagnostic.message` and its metadata in the request JSON and show them in history. The extra surrounding lines are not written to the history record. `save_drafts = false` omits draft text; `private_mode = true` disables history writes and project threads. Standalone keeps one-shot replies and diffs in memory unless you opt into `save_results` or `save_source`. The dotfiles enable `save_results` and `save_selection`. History cannot reapply patches. Remove a leftover `thread.lock` only after confirming its owner and Pi process are gone.
- Set `model = { provider = "…", id = "…" }` and optional `thinking` in setup. `:PiModel` picks a model; `:PiModel provider/model` and `:PiModel reset` change only the editor override. Context alerts are yellow at 60% and red at 75%. Quota alerts are yellow at 20% remaining and red at 10% or on rate limits. Quota comes from an active Pi footer bridge with `@latentminds/pi-quotas`; without a recent matching snapshot, no quota alert appears.

## Test locally

With Python 3 and Neovim, run from this plugin directory:

```sh
nvim --headless -u NONE -l tests/run.lua
```

Set `PI_WORKBENCH_TEST_INSTALLED_PI=1` to include live Pi RPC startup and exact resume without sending a model prompt.

## Features

| Interaction | How to use it |
|---|---|
| Ask about code | Select text and press `<leader>aq`, or run `:PiAsk cursor`. For an Ex range, use `:10,14PiAsk`. |
| Continue a project conversation | `<leader>aq` in Normal mode or `:PiAsk project` resumes the worktree's Pi thread. |
| Propose an edit | `<leader>ae` replaces the selection or, in Normal mode, inserts before the cursor. `:10,14PiEdit` targets a line range. |
| Fix a diagnostic | `<leader>af` / `:PiFix` sends the problem at the cursor with local code context and your instruction. |
| Review or cancel | `<leader>av` / `:PiView` opens the result. In a diff, `]a` and `[a` move between hunks; select diff lines before `r` to include them in a revision. `:PiCancel` stops a request or dismisses its proposal. |
| Find or jump to sources | Attach relevant files first. `:PiSearch` returns previews via `:PiView`; `<leader>al` / `:PiLocate` opens verified locations in a new quickfix list. |
| Browse history or check status | `<leader>ah` / `:PiHistory` shows past requests and diagnostics. Snacks Ctrl-R recalls a draft. `<leader>as` / `:PiStatus` shows readiness, usage, and request status; `r` refreshes. |
| Hand off to Rex | `<leader>ap` / `:PiPromote` resumes the project thread in a new Rex tab with normal Pi permissions. The handoff is one-way; the editor stops writing to that thread. |
