import assert from "node:assert/strict";
import test from "node:test";

import editorPolish, {
  createPickerTheme,
  PolishedEditor,
  styleFileMentions,
} from "../extensions/editor-polish.ts";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";

const baseEditorTheme = {
  borderColor: (text: string) => text,
  selectList: {
    selectedPrefix: (text: string) => text,
    selectedText: (text: string) => text,
    description: (text: string) => text,
    scrollInfo: (text: string) => text,
    noMatch: (text: string) => text,
  },
};

const identityTheme = {
  bg: (_token: string, text: string) => text,
  bold: (text: string) => text,
  fg: (_token: string, text: string) => text,
};

test("file mentions are styled without treating email addresses as mentions", () => {
  const line = "Review @src/app.ts and foo@example.com plus @\"docs/my plan.md\"";
  assert.equal(
    styleFileMentions(line, (text) => `<file>${text}</file>`),
    "Review <file>@src/app.ts</file> and foo@example.com plus <file>@\"docs/my plan.md\"</file>",
  );
});

test("file mention styling survives cursor ANSI sequences", () => {
  const line = "Open @src/\x1b[7ma\x1b[0mpp.ts";
  const rendered = styleFileMentions(line, (text) => `[${text}]`);
  assert.equal(rendered, "Open [@src/]\x1b[7m[a]\x1b[0m[pp.ts]");
});

test("picker selection uses a full-width row without the arrow", () => {
  const picker = createPickerTheme(baseEditorTheme, () => identityTheme, () => 24);
  const selected = picker.selectList.selectedText("→ src/app.ts");
  assert.equal(visibleWidth(selected), 24);
  assert.match(selected, /^  src\/app\.ts/);
  assert.doesNotMatch(selected, /→/);
});

test("polished editor renders @files with the OpenCode warning treatment", () => {
  const semanticTheme = {
    ...identityTheme,
    bold: (text: string) => `<bold>${text}</bold>`,
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
  };
  const editor = new PolishedEditor(
    { terminal: { rows: 30 }, requestRender() {} } as any,
    baseEditorTheme,
    { matches: () => false } as any,
    () => semanticTheme,
  );
  editor.setText("Check @README.md");
  // Pi's editor emits nonprinting APC cursor markers inside the styled text.
  const output = stripTerminalSequences(editor.render(60).join("\n"));
  assert.match(output, /<bold><warning>@README\.md<\/warning><\/bold>/);
});

test("tab toggles mode unless autocomplete is already visible", () => {
  let toggles = 0;
  const editor = new PolishedEditor(
    { terminal: { rows: 30 }, requestRender() {} } as any,
    baseEditorTheme,
    { matches: () => false } as any,
    () => identityTheme,
    () => { toggles += 1; },
  );
  editor.handleInput("\t");
  assert.equal(toggles, 1);

  (editor as any).isShowingAutocomplete = () => true;
  editor.handleInput("\t");
  assert.equal(toggles, 1);
});

test("escape requires confirmation while an agent is running and ctrl-c exposes the exit hint", () => {
  const hints: string[] = [];
  let interrupts = 0;
  const editor = new PolishedEditor(
    { terminal: { rows: 30 }, requestRender() {} } as any,
    baseEditorTheme,
    {
      matches(data: string, action: string) {
        return (data === "\x1b" && action === "app.interrupt") || (data === "\x03" && action === "app.clear");
      },
    } as any,
    () => identityTheme,
    () => {},
    () => true,
    (kind) => hints.push(kind),
  );
  (editor as any).onEscape = () => { interrupts += 1; };

  editor.handleInput("\x1b");
  assert.equal(interrupts, 0);
  assert.equal(hints.at(-1), "interrupt-confirm");
  editor.handleInput("\x1b");
  assert.equal(interrupts, 1);
  assert.equal(hints.at(-1), "clear");

  editor.handleInput("\x03");
  assert.equal(hints.at(-1), "exit-confirm");
});

test("extension installs the editor only for TUI sessions", () => {
  let sessionStart: ((event: unknown, ctx: any) => void) | undefined;
  editorPolish({
    on(name: string, handler: (event: unknown, ctx: any) => void) {
      if (name === "session_start") sessionStart = handler;
    },
    events: { emit() {} },
  });

  let factory: unknown;
  sessionStart?.({}, { mode: "print", ui: { setEditorComponent() { throw new Error("unexpected"); } } });
  sessionStart?.({}, {
    mode: "tui",
    ui: {
      theme: identityTheme,
      setEditorComponent(value: unknown) { factory = value; },
    },
  });
  assert.equal(typeof factory, "function");
});
