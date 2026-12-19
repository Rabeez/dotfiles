import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters as plain } from "node:util";
import { createEventBus, getPackageDir, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, TuiAltScreen, visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { EVENTS } from "../lib/contracts/events.ts";
import { createLiveWorkPanel, LiveWorkPanel, WatcherFleet, type AgentRow, type WatcherRow } from "../lib/visual-polish/live-work.ts";

const { loadThemeFromPath, setThemeInstance } = await import(`${getPackageDir()}/dist/modes/interactive/theme/theme.js`);
const { createChatViewport } = await import(`${getPackageDir()}/dist/modes/interactive/chat-viewport.js`);
const themeFor = (scheme: string) => loadThemeFromPath(fileURLToPath(new URL(`../themes/catppuccin-neutral-${scheme}.json`, import.meta.url)), "truecolor");
const agents: AgentRow[] = [
  { id: "foreground:run:0", label: "worker", task: "Update the widget", phase: "running", status: "read 中文.ts" },
  { id: "async:run:1", label: "reviewer", task: "Check mouse routing", phase: "waiting", status: "Needs input" },
];
const watchers: WatcherRow[] = [
  { id: "watch:one", kind: "watch", label: "Compile", target: "async run abcd", startedAt: 1000, deadlineAt: 61_000 },
  { id: "poll:two", kind: "poll", label: "Next completion", preview: ["**Compiling sources**", "", ...Array.from({ length: 30 }, (_, i) => `- output ${i}`)], startedAt: 4000, deadlineAt: 44_000 },
];
const click = (y: number, x = 2, shift = false) => ({ type: "click", button: "left", x, y, shift }) as TuiMouseEvent;
const snapshot = (sessionId = "test") => ({ agents, watchers, sessionId, handled: false, openAgent: async (_id?: string) => {} });

for (const scheme of ["latte", "mocha"]) {
  test(`inline rows render in order and stay clickable after collapsing in ${scheme}`, () => {
    const opened: unknown[] = [];
    let now = 9000;
    const panel = new LiveWorkPanel({ theme: themeFor(scheme), getSnapshot: () => snapshot(),
      getRows: () => 26, open: (section, id) => { opened.push([section, id]); }, clock: () => now });
    assert.deepEqual(panel.render(120).map(plain), [" ▸ Subagents · 1 running · 1 need input", " ▸ Watchers / polls · 1 armed · 1 polling"]);
    panel.handleMouse(click(1));
    panel.handleMouse(click(0));
    for (const width of [29, 120]) {
      const lines = panel.render(width);
      assert(lines.every(line => visibleWidth(line) <= width));
      assert.match(plain(lines[0]), /Subagents · 1 running/);
      assert.match(plain(lines[1]), /worker · read/);
      assert.match(plain(lines[2]), /reviewer · Needs input/);
      assert.match(plain(lines[3]), /Watchers \/ polls · 1 arme(?:d|…)/);
    }
    const previous = panel.render(120)[1];
    now += 120;
    assert.notEqual(panel.render(120)[1], previous, "spinner should advance");
    assert.equal(panel.handleMouse(click(2, 3, true)), undefined);
    assert.equal(panel.handleMouse(click(2, 119)), undefined);
    assert.equal(panel.handleMouse(click(2))?.handled, true);
    assert.equal(panel.handleMouse(click(0))?.render, true);
    assert.match(plain(panel.render(120)[0]), /▸ Subagents/);
    assert.match(plain(panel.render(120)[1]), /Watchers/);
    assert.equal(panel.handleMouse(click(3))?.handled, true);
    assert.deepEqual(opened, [["agents", "async:run:1"], ["watchers", "poll:two"]]);
    assert.equal(panel.handleMouse(click(1))?.render, true);
    assert.equal(panel.render(120).length, 2);
  });

  test(`watcher preview tracks time, selection, and resize in ${scheme}`, () => {
    let now = 9000;
    let closed = false;
    let rows = watchers;
    const theme = themeFor(scheme);
    setThemeInstance(theme);
    const fleet = new WatcherFleet({ theme, getWatchers: () => rows, getRows: () => 24,
      matches: (data, key) => key.endsWith(`.${data}`), requestRender() {}, close: () => { closed = true; },
      initialId: "poll:two", clock: () => now });
    const render = (width: number) => {
      const lines = fleet.render(width);
      assert(lines.every(line => visibleWidth(line) <= width));
      assert(lines.length <= 20);
      return lines.map(plain).join("\n");
    };
    assert.match(render(36), /› Next completion/);
    const collapsed = render(76);
    assert.match(collapsed, /▸ Poll · Polling · 35s left/);
    assert.match(collapsed, /Compiling sources/);
    assert.doesNotMatch(collapsed, /\*\*Compiling sources|elapsed|Wait window/);
    fleet.handleMouse(click(3, 32));
    assert.match(render(76), /5s elapsed · 40s total/);
    now += 2000;
    assert.match(render(76), /▾ Poll · Polling · 33s left/);
    for (let i = 0; i < 10; i++) fleet.handleMouse({ type: "wheel", wheelDelta: 3, x: 32, y: 9 } as TuiMouseEvent);
    const scrolled = render(76);
    assert.match(scrolled, /output 29/);
    assert.match(scrolled, /7s elapsed · 40s total/);
    assert.doesNotMatch(scrolled, /Compiling sources/);
    fleet.handleInput("up");
    assert.match(render(76), /› Compile[\s\S]*async run abcd/);
    fleet.handleMouse(click(5));
    assert.match(render(76), /› Next completion/);
    rows = [watchers[0]];
    assert.match(render(36), /› Compile/);
    rows = [];
    assert.match(render(76), /No armed watches or active polls/);
    fleet.handleInput("cancel");
    assert(closed);
  });
}

test("native fullscreen paints below the working counts and routes clicks without taking prompt focus", () => {
  const terminal = { columns: 80, rows: 24, write() {}, hideCursor() {}, showCursor() {} };
  const tui = new TuiAltScreen(terminal as any) as any;
  const opened: unknown[] = [];
  const panel = new LiveWorkPanel({ theme: themeFor("mocha"), getSnapshot: () => snapshot(),
    getRows: () => terminal.rows, open: (section, id) => { opened.push([section, id]); } });
  const widgetsAbove = new Container();
  widgetsAbove.addChild(panel);
  const editor = { render: () => ["Prompt"], handleInput() {}, invalidate() {} };
  const { root } = createChatViewport({ document: new Container(), pendingMessages: new Container(),
    status: { render: () => ["Reasoning", "2 searches"], invalidate() {} }, widgetsAbove,
    editor, widgetsBelow: new Container(), footer: new Container() });
  tui.beforeTerminalStart();
  tui.setLayoutRoot(root);
  tui.setFocus(editor);
  const paint = () => {
    tui.doRender();
    return (tui.getScreenLines() as string[]).map(plain);
  };
  const press = (row: number) => {
    assert(row > 0);
    tui.handleTerminalInput(`\x1b[<0;4;${row}M`);
    tui.handleTerminalInput(`\x1b[<0;4;${row}m`);
  };
  let screen = paint();
  assert.match(screen.join("\n"), /Reasoning[\s\S]*2 searches[\s\S]*Subagents[\s\S]*Watchers \/ polls[\s\S]*Prompt/);
  press(screen.findIndex(line => line.includes("Subagents")) + 1);
  screen = paint();
  press(screen.findIndex(line => line.includes("reviewer")) + 1);
  assert.deepEqual(opened, [["agents", "async:run:1"]]);
  press(screen.findIndex(line => line.includes("Subagents")) + 1);
  screen = paint();
  assert.doesNotMatch(screen.join("\n"), /reviewer/);
  assert.equal(tui.getFocusedComponent(), editor);
});

test("live work registers above the prompt, routes exact keys, and ignores other sessions", async () => {
  const events = createEventBus();
  const panel = createLiveWorkPanel({ events });
  const opens: Array<string | undefined> = [];
  let widget: LiveWorkPanel | undefined;
  let overlay: WatcherFleet | undefined;
  const theme = themeFor("mocha");
  setThemeInstance(theme);
  const tui = { requestRender() {}, terminal: { rows: 28 } };
  const ctx = { mode: "tui", sessionManager: { getSessionId: () => "test" }, ui: {
    setWidget(_name: string, factory: any, options: any) {
      assert.equal(options.placement, "aboveEditor");
      widget = factory(tui, theme);
    },
    custom(factory: any, options: any) {
      assert.equal(options.overlay, true);
      overlay = factory(tui, theme, { matches() {} }, assert.fail);
      return Promise.resolve();
    },
  } } as unknown as ExtensionContext;
  panel.start(ctx);
  try {
    assert(widget);
    assert.deepEqual(widget.render(80), []);
    const foreign = snapshot("another-session");
    events.emit(EVENTS.liveWorkSnapshot, foreign);
    assert.equal(foreign.handled, false);
    const active = { ...snapshot(), openAgent: async (id?: string) => { opens.push(id); } };
    events.emit(EVENTS.liveWorkSnapshot, active);
    assert.equal(active.handled, true);
    widget.render(80);
    widget.handleMouse(click(1));
    widget.handleMouse(click(0));
    widget.render(80);
    widget.handleMouse(click(1));
    await Promise.resolve();
    assert.deepEqual(opens, ["foreground:run:0"]);
    widget.handleMouse(click(5));
    await Promise.resolve();
    assert(overlay);
    assert.match(overlay.render(76).map(plain).join("\n"), /› Next completion/);
  } finally { panel.stop(); }
});
