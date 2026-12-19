# Pi Command Palette

The local palette puts Pi actions behind one searchable picker. Labels and categories are for scanning; the preview explains what a selection will change, such as the active model, stored default, or conversation history. Stateful and idle-only actions keep the same requirements as their underlying commands.

Open it with `Ctrl+P` or `/palette` in the Pi TUI. To change an entry, update the [catalog](catalog.ts) and [extension wiring](../../extensions/command-palette.ts) together. From `.pi/agent`, run `node --test tests/command-palette.test.ts` to check the picker behavior.
