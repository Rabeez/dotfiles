import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPackageDir, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { ScrollView, stripTerminalSequences, TuiAltScreen, visibleWidth, VStack, type Component, type Terminal } from "@earendil-works/pi-tui";
import { ActivePromptOverlay, ActivePromptStrip, activePromptFromMessage, renderActivePrompt } from "../lib/visual-polish/active-prompt.ts";
import { ResponsiveSidebarCompositor } from "../extensions/sidebar.ts";

const { loadThemeFromPath } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/theme/theme.js")).href);
const theme: Theme = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
const plain = stripTerminalSequences;

const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
const prompt = "Keep a close eye on the terminal width, including 日本語 and emoji 👋.\n\n" +
  Array.from({ length: 45 }, (_, i) => `Line ${i + 1} has a condition.`).join("\n") + "\nLast line of the prompt.";

test("prompt preview wraps to two rows, with the live thinking color and a faint rule", () => {
  const excerpt = activePromptFromMessage(user(prompt))!.excerpt;
  for (const width of [1, 8, 11, 19, 58, 120]) {
    const rows = renderActivePrompt(excerpt, width, theme, "high");
    assert.equal(rows.length, 3);
    assert.ok(rows.every((line) => visibleWidth(line) <= width));
    assert.match(plain(rows[1]), /…$/);
    assert.equal(plain(rows[2]), "─".repeat(width));
    assert.ok(rows[2].startsWith("\x1b[2m"));
  }
  const [head, continuation, rule] = renderActivePrompt("short prompt", 70, theme, "high");
  assert.equal(plain(head), "You asked  short prompt");
  assert.equal(continuation, "");
  assert.ok(head.includes(theme.getThinkingBorderColor("high")(theme.bold("You asked"))));
  assert.ok(head.includes(theme.fg("dim", "short prompt")));
  assert.notEqual(rule, renderActivePrompt("short prompt", 70, theme, "off")[2]);
});

test("prompt display keeps whitespace in the full view and ignores extension notices and terminal escapes", () => {
  assert.deepEqual(activePromptFromMessage(user("\x1b[31mFirst\x1b[0m\r\n\r\n\tSecond")), {
    excerpt: "First Second", text: "First\n\n    Second",
  });
  assert.equal(activePromptFromMessage({ role: "assistant", content: "Reply" }), undefined);
  assert.equal(activePromptFromMessage({ role: "custom", content: "Context" }), undefined);
  assert.equal(activePromptFromMessage(user('<pi_subagents_notice type="test" origin="automated message from the pi-subagents extension, not typed by the user">notice')), undefined);
  assert.equal(activePromptFromMessage({ role: "user", content: [{ type: "image", data: "not displayed" }] })?.excerpt, "[Image attachment]");
});

test("sticky prompt stays above the scrolling transcript and opens a scrollable snapshot by click", () => {
  let input!: (data: string) => void;
  const terminal = {
    columns: 140, rows: 14, start(handler: typeof input) { input = handler; },
    stop() {}, write() {}, hideCursor() {}, showCursor() {},
  };
  const tui = new TuiAltScreen(terminal as unknown as Terminal, false);
  const leaf = (lines: string[]) => ({ render: () => lines, invalidate() {} });
  const transcript = new ScrollView(leaf(Array.from({ length: 50 }, (_, i) => `Transcript ${i}`)), { primary: true, follow: "end" });
  tui.setLayoutRoot(new VStack([{ component: transcript, basis: 0, grow: 1 }, new VStack([{ component: leaf(["editor"]), minSize: 3 }])]));
  let opened = 0;
  const ui = {
    theme,
    custom(factory: (host: typeof tui, theme: unknown, keys: unknown, done: () => void) => Component) {
      opened++;
      return new Promise<void>((resolve) => {
        const overlay = tui.showOverlay(factory(tui, theme, { matches: () => false }, () => { overlay.hide(); resolve(); }), { anchor: "center", width: "90%", margin: 1 });
      });
    },
  } as unknown as ExtensionContext["ui"];
  const strip = new ActivePromptStrip(ui, () => "high", () => tui.requestRender());
  const compositor = new ResponsiveSidebarCompositor(tui, () => ["SIDEBAR"], () => [], (width) => width >= 121, undefined, strip);
  compositor.install();
  const screen = () => {
    tui.renderNow(true);
    return tui.getScreenLines().map(plain);
  };
  const mouse = (button: number, x: number, y: number, release = false) => input(`\x1b[<${button};${x + 1};${y + 1}${release ? "m" : "M"}`);
  const click = (x: number, y: number) => { mouse(0, x, y); mouse(0, x, y, true); };
  tui.start();
  try {
    assert.doesNotMatch(screen().join("\n"), /You asked/);
    strip.accept(user(prompt));
    const wide = screen();
    assert.match(wide[0], /^ {2}You asked  Keep a close eye/);
    assert.match(wide[1], /Line 2 has a condition/);
    assert.match(wide[2], /^ {2}─+ │/);
    assert.ok(wide.some((line) => line.includes("SIDEBAR")));
    transcript.scrollToStart();
    const scrolled = screen();
    assert.deepEqual(scrolled.slice(0, 3), wide.slice(0, 3));
    assert.match(scrolled[3], /Transcript 0/);
    terminal.columns = 38;
    const narrow = screen();
    assert.match(narrow[0], /^ {2}You asked  Keep a close eye/);
    assert.match(narrow[1].trimEnd(), /^ {2}\S.*…$/);
    assert.equal(narrow[2], `  ${"─".repeat(34)}  `);
    click(1, 0); // left padding isn't part of the clickable strip
    click(36, 0); // right padding isn't either
    click(5, 2);
    assert.equal(opened, 0);
    click(15, 1);
    assert.equal(opened, 1);
    assert.match(screen().join("\n"), /Line 1 has a condition/);
    const popupY = screen().findIndex((row) => row.includes("Line 1 has a condition"));
    mouse(65, 10, popupY);
    assert.match(screen().join("\n"), /2–10\/50/);
    input("\x1b[6~"); // page down
    assert.match(screen().join("\n"), /Line 1[3-9] has a condition/);
    input("\x1b[F"); // end
    assert.match(screen().join("\n"), /Last line of the prompt/);
    terminal.columns = 65;
    assert.ok(screen().every((line) => visibleWidth(line) <= 65));
    input("\x1b");
    assert.match(screen()[0], /You asked/);
    assert.doesNotMatch(screen().join("\n"), /Last line of the prompt/);
    strip.accept({ role: "assistant", content: "Finished reply" });
    assert.match(screen()[0], /You asked  Keep a close eye/);
    strip.accept(user("Queued follow-up, now delivered"));
    assert.match(screen()[0], /Queued follow-up, now delivered/);
    strip.reset();
    assert.doesNotMatch(screen().join("\n"), /You asked/);
  } finally {
    strip.reset();
    compositor.dispose();
    tui.stop({ preserveScreen: true });
  }
});

test("popup drag selection and copying stay within prompt text, including across soft wraps", () => {
  let input!: (data: string) => void;
  const terminal = {
    columns: 50, rows: 14, start(handler: typeof input) { input = handler; },
    stop() {}, write() {}, hideCursor() {}, showCursor() {},
  };
  const tui = new TuiAltScreen(terminal as unknown as Terminal, false);
  tui.addChild({ render: () => Array(terminal.rows).fill("TRANSCRIPT".repeat(5)), invalidate() {} });
  const copied: string[] = [];
  let autoCopy = true;
  const tail = "a continuation with  spaces, and enough words to wrap twice";
  const popup = new ActivePromptOverlay(`First 👩🏽‍💻 line\n\n  ${tail}\nLast line`, tui, () => theme, () => "medium", () => overlay.hide(), {
    autoCopy: () => autoCopy,
    matchesCopy: (data) => data === "\x18",
    copy: (text) => copied.push(text),
  });
  const mouse = (button: number, x: number, y: number, release = false) => input(`\x1b[<${button};${x + 1};${y + 1}${release ? "m" : "M"}`);
  tui.start();
  const overlay = tui.showOverlay(popup, { anchor: "center", width: 26, margin: 1 });
  try {
    tui.renderNow(true);
    const { row, col, width, height } = overlay.getBounds()!;
    // Start on the second cell of a wide grapheme and release outside the right and bottom edges.
    mouse(0, col + 8, row + 1);
    mouse(32, terminal.columns - 1, terminal.rows - 1);
    mouse(0, terminal.columns - 1, terminal.rows - 1, true);
    assert.deepEqual(copied, [`👩🏽‍💻 line\n\n  ${tail}\nLast line`]);
    assert.equal(tui.hasActiveSelection(), false);
    assert.ok(popup.render(width)[1].includes(theme.bg("selectedBg", "👩🏽‍💻 line")));
    assert.ok(!popup.render(width)[0].includes(theme.getBgAnsi("selectedBg")));

    autoCopy = false;
    mouse(0, col + 4, row + height - 3); // "Last" up to the t, in reverse.
    mouse(32, 0, 0);
    mouse(0, 0, 0, true);
    assert.equal(copied.length, 1);
    input("\x18");
    assert.equal(copied[1], `First 👩🏽‍💻 line\n\n  ${tail}\nLast`);
    assert.equal(tui.hasActiveSelection(), false);

    mouse(0, col + width - 3, row);
    mouse(0, col + width - 3, row, true);
    assert.equal(overlay.getBounds(), undefined);
  } finally {
    tui.stop({ preserveScreen: true });
  }
});

test("resuming and changing branches restores only the latest delivered user prompt", () => {
  const strip = new ActivePromptStrip({ theme } as ExtensionContext["ui"], () => "medium", () => {});
  const message = (value: unknown) => ({ type: "message", message: value });
  const earlier = message(user("Earlier question"));
  strip.restore([
    earlier,
    message(user("Latest delivered question")),
    message({ role: "assistant", content: "Finished reply" }),
    message(user('<pi_subagents_notice type="test" origin="automated message from the pi-subagents extension">notice')),
    { type: "custom_message", message: user("Not a delivered prompt") },
  ]);
  assert.equal(plain(strip.render(80)[0]), "You asked  Latest delivered question");
  strip.restore([earlier]);
  assert.equal(plain(strip.render(80)[0]), "You asked  Earlier question");
  strip.restore([]);
  assert.equal(strip.visible, false);
  assert.deepEqual(strip.render(80), []);
});

test("popup layout preserves the full prompt across resizes", () => {
  const tui = { terminal: { rows: 12 } as Terminal, requestRender() {} };
  const phrase = "日本語の行 with a long word: terminal-width-aware";
  const popup = new ActivePromptOverlay(`First line\n\n  ${phrase}\nLast line`, tui, () => theme, () => "medium", () => {});
  const narrow = popup.render(18);
  assert.ok(narrow.every((line) => visibleWidth(line) === 18));
  const wide = popup.render(65).map(plain);
  assert.match(wide[2], /^│ +│$/);
  assert.ok(wide[3].startsWith(`│  ${phrase}`));
  assert.match(wide[4], /^│Last line /);
});
