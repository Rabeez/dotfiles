# Python environments

Never install Python packages into system Python. Use the project's managed environment (Pixi or uv), and install dependencies through that project manager. If a task needs third-party Python packages and there is no managed project, stop and ask where to work rather than falling back to a global install.

# Pi command palette

- For any new user-triggered Pi feature, ask which entry points to expose before implementing: command palette only, slash command only, or both. Do not assume one or add a second entry point on your own. An explicit choice in the request already answers the question.
- Add top-level actions to the [catalog](lib/command-palette/catalog.ts) and wire them in the [palette extension](extensions/command-palette.ts). Reuse the underlying action and its idle requirements.
- Keep labels short and searchable. Write one or two short sentences for the word-wrapped preview: start with what selecting the action does, then explain a relevant consequence or limit. Call out effects on history, defaults, reloading, or confirmation when they matter. Don't repeat the label, add filler, or hard-wrap. When the toggle state is known, describe what the next selection will do.
- Categorize by what the user is doing: `CHAT` for writing and asking; `MODE` for permissions and operating modes; `VIEW` for display and read-only reference; `AGENTS` for delegation; `MODEL` for model choice and reasoning effort; `SESSION` for conversation history and lifecycle; `TOOLS` for integrations; `SYSTEM` for Pi-wide operations. Reuse these categories. Reserve status tags such as `CURRENT` and `OFF` for secondary pickers. If a new top-level category is needed, give it a distinct theme color in the renderer and check it in both themes.
- Keep the picker to the label and bracket-free color-coded category. Put the explanation in the preview. When changing layout, check a wide and narrow render. Run `node --test tests/command-palette.test.ts` from the Pi agent directory.

# Subagent delegation

You have standing permission to delegate across projects without waiting for an explicit request. Proactively use subagents when an independent review would materially improve confidence or when bounded, independent subtasks can run in parallel to save time or improve coverage. Keep small or tightly coupled tasks local, and respect any task or project restriction on delegation.

Use the smallest useful number of children. Give each child a narrow task and verification criteria; keep one writer per file set. Continue independent work while children run and verify consequential findings yourself. Use `delegate` for generic scheduled checks so they inherit the active model. See the [role guide](lib/subagents/README.md) for role selection and model routing.