import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import { Text, TruncatedText, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { UI_COLORS, uiFg, uiBg } from "../lib/visual-polish/colors.ts";
import { installQueuedMessageColors, installScrollToEndPill } from "../lib/visual-polish/ui-hooks.ts";
import { diffCountText, diffHeadingColors } from "../lib/visual-polish/diff-colors.ts";
import { createCompactToolRenderers } from "../lib/visual-polish/tools.ts";

const root = getPackageDir();
const { createInteractiveTuiReference } = await import(pathToFileURL(join(root, "dist/modes/interactive/tui-renderer.js")).href);
const { loadThemeFromPath } = await import(pathToFileURL(join(root, "dist/modes/interactive/theme/theme.js")).href);
const mocha = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
const latte = loadThemeFromPath(new URL("../themes/catppuccin-neutral-latte.json", import.meta.url).pathname, "truecolor");
const caps = (text: string) => [text.match(//g)?.length ?? 0, text.match(//g)?.length ?? 0];

function assertRgb(text: string, rgb: string): void { assert.ok(text.includes(`38;2;${rgb}m`), JSON.stringify(text)); }

test("semantic roles resolve to exact Mauve, Blue and status colors in both palettes", () => {
  for (const [theme, primary, secondary, green, yellow, red] of [
    [mocha, "203;166;247", "137;180;250", "166;227;161", "249;226;175", "243;139;168"],
    [latte, "136;57;239", "30;102;245", "64;160;43", "223;142;29", "210;15;57"],
  ] as const) {
    assertRgb(uiFg(theme, "primary", "Heading"), primary);
    assertRgb(uiFg(theme, "secondary", "Clickable"), secondary);
    assertRgb(uiFg(theme, "success", "OK"), green);
    assertRgb(uiFg(theme, "warning", "Warning"), yellow);
    assertRgb(uiFg(theme, "error", "Error"), red);
    assert.equal(uiBg(theme, "main", "prose"), "prose");
    assert.notEqual(uiBg(theme, "panel", "panel"), uiBg(theme, "userMessage", "panel"));
  }
});

test("jump pill installs/reloads/restores through Pi's real rebinding TUI proxy", () => {
  const raw: any = { scrollToEndIndicator: () => " ↓ Jump to latest message · Ctrl+End " };
  const proxy = createInteractiveTuiReference(() => raw);
  const first = installScrollToEndPill(proxy, mocha);
  const current = installScrollToEndPill(proxy, mocha);
  assert.deepEqual(caps(proxy.scrollToEndIndicator()), [1, 1]);
  first();
  assert.deepEqual(caps(proxy.scrollToEndIndicator()), [1, 1], "stale footer cleanup must not remove the latest owner");
  current();
  assert.deepEqual(caps(proxy.scrollToEndIndicator()), [0, 0]);
  assert.equal(raw[Symbol.for("rabeez.pi.scroll-to-end-pill")], undefined);
  for (let i = 0; i < 12; i++) {
    const restore = installScrollToEndPill(proxy, mocha);
    assert.deepEqual(caps(proxy.scrollToEndIndicator()), [1, 1]);
    restore();
  }
});

test("jump pill heals legacy stacked caps and follows live theme changes", () => {
  const raw: any = { scrollToEndIndicator: () => "    ↓ Jump to latest message · Ctrl+End    " };
  const proxy = createInteractiveTuiReference(() => raw);
  let active = mocha;
  const restore = installScrollToEndPill(proxy, () => active);
  try {
    assert.deepEqual(caps(proxy.scrollToEndIndicator()), [1, 1]);
    assert.match(stripTerminalSequences(proxy.scrollToEndIndicator()), /^ ↓ Jump to latest message · Ctrl\+End $/);
    assertRgb(proxy.scrollToEndIndicator(), "137;180;250");
    active = latte;
    assertRgb(proxy.scrollToEndIndicator(), "30;102;245");
  } finally { restore(); }
});

test("renderer replacement and stale cleanup cannot stack or remove a new pill", () => {
  let raw: any = { scrollToEndIndicator: () => "old renderer" };
  const proxy = createInteractiveTuiReference(() => raw);
  const old = installScrollToEndPill(proxy, mocha);
  raw = { scrollToEndIndicator: () => "new renderer" };
  const current = installScrollToEndPill(proxy, mocha);
  old();
  assert.deepEqual(caps(proxy.scrollToEndIndicator()), [1, 1]);
  assert.match(stripTerminalSequences(proxy.scrollToEndIndicator()), /new renderer/);
  current();
  assert.equal(proxy.scrollToEndIndicator(), "new renderer");
});

test("padded Steering/Follow-up labels override old pink and track live palette", () => {
  let active = mocha;
  const restore = installQueuedMessageColors(() => active);
  try {
    for (const label of ["Steering", "Follow-up"]) {
      const input = `\x1b[38;2;245;194;231m${label}: inspect colors\x1b[39m`;
      const component = new TruncatedText(input, 1, 0);
      const output = component.render(80)[0];
      assertRgb(output, "203;166;247");
      assert.ok(!output.includes("38;2;245;194;231m"));
      assert.match(stripTerminalSequences(output), new RegExp(`^ ${label}: inspect colors`));
      assert.equal((component as any).text, input);
      active = latte;
      assertRgb(component.render(80)[0], "136;57;239");
      active = mocha;
    }
  } finally { restore(); }
});

test("native multiline queued messages keep the label Mauve and show only the muted preview", () => {
  for (const theme of [mocha, latte]) {
    const restore = installQueuedMessageColors(theme);
    try {
      for (const label of ["Steering:", "Follow-up:"]) {
        for (const newline of ["\n", "\r\n"]) {
          const component = new TruncatedText(theme.fg("dim", `${label} first line${newline}second line`), 1, 0);
          const [wide] = component.render(80);
          const [narrow] = component.render(16);
          const mauveLabel = theme.bold(theme.fg(UI_COLORS.primary, label));
          assert.ok(wide.startsWith(` ${mauveLabel} ${theme.fg(UI_COLORS.muted, "first line")}`), wide);
          assert.ok(narrow.startsWith(` ${mauveLabel}`), narrow);
          assert.equal(stripTerminalSequences(wide).trim(), `${label} first line`);
          assert.equal(visibleWidth(narrow), 16);
        }
      }
    } finally { restore(); }
  }
});

test("clickable tool labels use Blue while additions/removals have independent colors", () => {
  for (const theme of [mocha, latte]) {
    const renderer = createCompactToolRenderers("edit");
    const row = renderer.renderResult({ content: [{ type: "text", text: "Updated" }], details: { linesAdded: 5, linesRemoved: 4 } }, {}, theme, { args: { path: "a.ts" }, state: {}, isPartial: false }).render(100)[0];
    assert.ok(row.includes(theme.fg(UI_COLORS.secondary, "▸")));
    assert.ok(row.includes(theme.fg(UI_COLORS.addition, "+5")));
    assert.ok(row.includes(theme.fg(UI_COLORS.removal, "−4")));
    for (const [linesAdded, linesRemoved, expected, role] of [
      [5, 0, "+5", "addition"], [0, 4, "−4", "removal"], [0, 0, "Updated", "muted"],
    ] as const) {
      const component = renderer.renderResult({ content: [{ type: "text", text: "Updated" }], details: { linesAdded, linesRemoved } }, {}, theme, { args: { path: "a.ts" }, state: {}, isPartial: false });
      for (const width of [24, 100]) {
        const summary = component.render(width)[0];
        assert.ok(summary.includes(theme.fg(UI_COLORS[role], expected)), summary);
        assert.doesNotMatch(stripTerminalSequences(summary), /[+−-]0\b/);
      }
    }
    const source = new Text("← edit a.ts 1 edit (21 diff lines) +5 -4\nbody +5 -4", 0, 0);
    const original = source.render(100).slice();
    const adapter = diffHeadingColors(source, { linesAdded: 5, linesRemoved: 4 }, theme);
    const rows = adapter.render(100);
    assert.ok(rows[0].includes(theme.fg(UI_COLORS.addition, "+5")));
    assert.ok(rows[0].includes(theme.fg(UI_COLORS.removal, "-4")));
    assert.equal(rows[1], original[1], "source/diff body must not be recolored");
    assert.deepEqual(source.render(100), original);
    assert.equal(stripTerminalSequences(diffCountText("+5 −4", theme)), "+5 −4");
  }
});
