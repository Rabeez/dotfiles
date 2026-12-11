---
name: personal-docs
description: Write, revise, or audit practical documentation for personal projects, dotfiles, and local tools. Use for READMEs, setup and usage guides, troubleshooting, and maintainer notes. Prefer runnable commands, concise prose, and useful diagrams.
license: MIT
---

# Personal docs

Write for someone who wants to do a task now or change the project safely six months from now.

1. **Check the source.** Read local instructions and trace the public entry point through wrappers, config, and backends. Use code, help output, and existing tests to verify names, flags, order, paths, defaults, and side effects. Keep inventories in executable config or manifests; link to the file that owns each decision.
2. **Start with the task.** Use headings such as “Set up”, “Use”, “Recover”, and “Change”. Give the shortest safe path first: prerequisites, working directory, runnable command, expected result, and the next step if it fails. Put implementation notes after usage. Use a table for lookup and numbered steps when order matters. Omit sections that don't help.
3. **Make commands copyable.** Use language-tagged fences, no shell prompts, and explicit working directories when they matter. Explain placeholders outside the block. Separate preview from apply; say what changes, what remains intact, and which steps need confirmation. Don't put destructive alternatives in the same copyable block as a preview. Never expose credentials, private machine notes, or runtime state.
4. **Show structure when it saves words.** Use a `text` block for a small directory tree, a short flow (`input -> action -> result`), or a compact ownership map. Use plain ASCII, short labels, and a width that fits a terminal. If branches, boundaries, or interactions need a rendered diagram, load the `diagramming` skill and follow its conventions; don't invent parallel rules. Embed the render with meaningful alt text and keep its editable source alongside the documented assets. Don't require an image to recover commands or safety instructions.
5. **Review in place.** Follow relative links and heading anchors, inspect diagrams at reading size, and run safe help, preview, or fixture checks. Don't run a real install, restore, or deployment just to verify documentation. Consolidate repeated explanations rather than repeating them in more formats; preserve warnings and recovery paths. Leave third-party docs intact and remove scratch verification artifacts.
