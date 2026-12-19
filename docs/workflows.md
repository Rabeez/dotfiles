# Daily workflows

[Contents](../README.md) · [Terminal usage](terminal.md) · [Project management](project-management.md) · [Keyboard shortcuts](keyboard.md)

Examples of how I use this setup day to day. Each starts with a piece of work and follows it across the apps I use to finish it.

## Pick up a coding project

I switch to my coding workspace in OmniWM and use **Open Project** in Rex (`Ctrl+A`, then `f`). If I already have a session for the repo, I return to it instead of opening a new set of panes. Neovim stays on the code, Yazi shows nearby files, and a shell pane runs the checks. I move between editor splits and terminal panes with the same `Ctrl+h/j/k/l` keys.

For example, when I rename a module from Yazi opened inside Neovim, the language server can update imports in the affected buffers. I review and save those edits, run the relevant tests, and check the diff in lazygit before committing. If I’m in Ghostty and tmux instead, the project and pane shortcuts are similar, but the sessions are separate.

![Neovim source and a Yazi Markdown preview side by side in Rex](assets/terminal/rex-neovim-yazi.png)

## Read a README while working

I often start with the Yazi preview: hover over `README.md`, skim the headings, then press `+` if I need more room. Rex shows the rendered mddog image; tmux uses a Glow text preview. If I’m changing the document, I open it in regular Neovim, where Markdown styling and inline images let me check the text and figures as I edit.

When reading is the task, I have three terminal Markdown viewers:

- **[`mdview README.md`](../.config/nvim-mdview/README.md)** opens one file in my read-only Neovim profile. I use it when I want the usual editor motions without editing.
- **`mdd README.md`** opens a rendered view with mddog. I use it for a document with diagrams or more visual formatting.
- **`glow`** gives me a text view for browsing a directory or reading in a terminal where I don’t need images.

For example, I can find the build section in Yazi, read it in `mdview`, then return to the project shell without replacing the buffer I was editing.

## Inspect files before opening them

When I’m sorting an output folder, I start in Yazi rather than opening each file in a different app. The preview pane shows directory contents, syntax-highlighted source and data, images, PDFs, and notebooks. For a figure or PDF I want to inspect in a separate window, left `Option+p` sends the hovered file to macOS Quick Look. In Neovim I can also inspect a project file in a Snacks picker preview before opening it, or view an image inline alongside the Markdown that references it.

Once I’ve found the right file, I open it for editing or copy its path from Yazi. `c`, then `g` copies a path relative to the Git root, which is useful in a review or project note.

## Move a snippet between the shell and a note

If I need to share a change, I review the diff in the terminal, then use `git diff -- README.md | pbcopy` to send the text straight to the macOS clipboard. I can paste it into a note or a chat without selecting terminal output by hand. If I copied something else in between, `Option+V` opens Vicinae Clipboard History. I search for a line I remember, check the preview, and press `Return` to copy it again. Back in the shell, `pbpaste` reads the current clipboard as text for another command.

![Vicinae Clipboard History showing a filtered text item and its preview](assets/desktop/vicinae-clipboard.png)

## Review an agent’s proposed fix

For a diagnostic in Neovim, I start with Pi Workbench. `Space`, `a`, `f` proposes a fix for the diagnostic under the cursor. In Review I can read the diff and apply it, reject it, or ask for a revision. I run the checks myself before keeping the change.

If the issue turns into a wider investigation, `Space`, `a`, `p` hands the project thread off to Pi in Rex. I can keep the editor on the code and continue the investigation in the terminal, then return to the diff and tests before committing. The [coding agents guide](agents.md) covers the two interfaces and the handoff.

![Pi Workbench review showing a proposed change and its review actions](assets/agents/workbench-review.png)
