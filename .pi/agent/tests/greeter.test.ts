import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, visibleWidth } from "@earendil-works/pi-tui";
import { renderGreeter } from "../extensions/greeter.ts";

const theme = { fg: (_color: string, text: string) => text, getColorMode: () => "truecolor" } as unknown as Theme;
const keys = new KeybindingsManager({
  "app.exit": { defaultKeys: "ctrl+d", description: "Exit Pi" },
  "app.tools.expand": { defaultKeys: "ctrl+o", description: "Toggle tool output" },
  "app.editor.external": { defaultKeys: "ctrl+g", description: "Open editor" },
}, { "app.exit": "ctrl+q", "app.tools.expand": "f2" });

test("greeter centers a 2× Pi logo beside six aligned hints", () => {
  const rows = renderGreeter(100, 35, theme, keys, false, true);
  const body = rows.map(stripVTControlCharacters).filter((line) => line.trim());
  assert.equal(body.length, 6);
  // Account for the host spacer that precedes the component.
  assert.equal(rows.length - body.length + 1, Math.floor((35 - 6) / 2));
  const left = Math.min(...body.map((line) => line.search(/\S/)));
  const right = Math.max(...body.map((line) => line.length));
  assert.ok(Math.abs(left - (100 - right)) <= 1);
  const start = body[0].indexOf("Command palette");
  assert.deepEqual(body.map((row) => row.slice(start).trim().split(/ {2,}/)), [
    ["Command palette", "Ctrl+P"], ["Exit / close", "Ctrl+Q"], ["Startup help", "F2"],
    ["Bash syntax", "!cmd / !!cmd"], ["Slash syntax", "/command"], ["Full help", "/hotkeys"],
  ]);
  assert.deepEqual(body.map((row) => row.slice(left, left + 8)), [
    "        ", "██████  ", "██  ██  ", "████  ██", "██    ██", "        ",
  ]);
});

test("narrow greeter fits, and startup help follows Pi's expansion toggle", () => {
  for (const width of [14, 25, 36, 80]) {
    const rows = renderGreeter(width, 25, theme, keys, false, true);
    assert.ok(rows.every((line) => visibleWidth(line) <= width));
  }
  const narrow = renderGreeter(32, 25, theme, keys, false, false).map(stripVTControlCharacters).join("\n");
  assert.match(narrow, /██████/);
  assert.match(narrow, /Full help +\/hotkeys/);
  assert.doesNotMatch(narrow, /Ctrl\+P|External editor/);
  assert.match(renderGreeter(80, 32, theme, keys, true, true).join("\n"), /External editor +Ctrl\+G/);
});
