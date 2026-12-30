import assert from "node:assert/strict";
import test from "node:test";
import { ToastDispatcher, toastText, TOAST_ICONS, type Toast } from "../lib/toasts/dispatcher.ts";
import { ToastObserver } from "../lib/toasts/observer.ts";
import toasts, { loadToastApi } from "../extensions/toasts.ts";
import { stripTerminalSequences, visibleWidth, TuiMainScreen, TuiAltScreen } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";
import { loadThemeFromPath } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const makeObserver = () => { const items: Toast[] = []; return { items, observer: new ToastObserver((item) => items.push(item)) }; };

test("LSP lifecycle emits once per real transition, not per diagnostics snapshot", () => {
  const { items, observer } = makeObserver();
  const status = (state: string, reason = "ready") => observer.lsp({ version: 1, servers: [{ serverId: "lua_ls", root: "/repo", state, reason }] });
  status("attached"); status("attached"); status("detached", "transport"); status("detached", "exit"); status("attached"); status("detached", "shutdown");
  assert.equal(items.length, 3);
  assert.ok(items.every((item) => item.message.startsWith(TOAST_ICONS.lsp)));
  assert.deepEqual(items.map((item) => item.variant), ["success", "warning", "success"]);
});

test("MCP lifecycle covers real connected/failed/auth/disconnected/disabled/removal states", () => {
  const { items, observer } = makeObserver();
  const status = (state: string) => observer.mcp({ version: 1, servers: [{ name: "docs", state, toolCount: 0 }] });
  status("starting"); status("connecting"); assert.equal(items.length, 0);
  status("connected"); status("connected"); status("disconnected"); status("needs-auth"); status("failed"); status("disabled");
  observer.mcp({ version: 1, servers: [] });
  assert.equal(items.length, 6);
  assert.ok(items.every((item) => item.message.startsWith(TOAST_ICONS.mcp)));
  assert.equal(items[0].variant, "success");
  assert.equal(items[3].variant, "error");
});

test("context crosses exactly 75%, unknown doesn't rearm, known recovery does", () => {
  const { items, observer } = makeObserver();
  const sample = (percent: number | null) => observer.context({ model: { provider: "a", id: "b" }, getContextUsage: () => ({ percent, contextWindow: 100 }) });
  sample(74.99); sample(75); sample(90); sample(null); sample(99); sample(NaN);
  assert.equal(items.length, 1);
  sample(60); sample(75);
  assert.equal(items.length, 2);
  assert.equal(items[0].variant, "error");
});

test("quota thresholds use raw used percentages, not rounded or remaining values", () => {
  const { items, observer } = makeObserver();
  const sample = (usedPercent: number | null, limited = false, provider = "a") => observer.quota({ provider, windows: [{ label: "5h", usedPercent, limited }] });
  sample(89.99); assert.equal(items.length, 0);
  sample(90); sample(95); sample(null); sample(95); assert.equal(items.length, 1);
  sample(10); sample(90); assert.equal(items.length, 2);
  sample(95, false, "b"); assert.equal(items.length, 3);
  sample(20, true, "c"); assert.equal(items.length, 4);
});

test("Codex warns on free quota, announces credit fallback once, then reports exhaustion if credits run out", () => {
  const { items, observer } = makeObserver();
  const sample = (usedPercent: number, usingCredits = false) => observer.quota({
    provider: "openai-codex", usingCredits, windows: [{ label: "5h", usedPercent }],
  });
  sample(90);
  sample(99);
  sample(100, true);
  sample(100, true);
  assert.equal(items.length, 2);
  assert.match(items[0].message, /5h 90\.0% used/);
  assert.match(items[1].message, /free quota exhausted · using credits/);
  assert.equal(items[1].variant, "warning");
  sample(100);
  sample(100);
  assert.equal(items.length, 3);
  assert.match(items[2].message, /5h 100\.0% used/);
  sample(0);
  sample(100, true);
  assert.equal(items.length, 4);
  assert.match(items[3].message, /using credits/);
});

test("session-search startup sync toasts once; periodic refreshes stay silent", () => {
  const { items, observer } = makeObserver();
  observer.footer({ statuses: { "other-plugin": "Sessions: do not infer producer" } });
  observer.footer({ statuses: { "session-search": "warming" } });
  assert.equal(items.length, 0);
  observer.footer({ statuses: { "session-search": "Sessions: +2 (20 total)" } });
  observer.footer({ statuses: { "session-search": "Sessions: +2 (20 total)" } });
  assert.equal(items.length, 1);
  assert.match(items[0].message, /Sessions: \+2/);
  observer.footer({ statuses: {} });
  observer.footer({ statuses: { "session-search": "Sessions synced: +1 (21 total)" } });
  observer.footer({ statuses: {} });
  observer.footer({ statuses: { "session-search": "Sessions synced: +2 (23 total)" } });
  assert.equal(items.length, 1);
});

test("toast text removes ANSI, OSC links, control bytes and line breaks", () => {
  const text = toastText("\x1b[31mred\x1b[0m\n\x1b]8;;https://invalid\x07link\x1b]8;;\x07\x00");
  assert.equal(text, "red link");
});

test("dispatcher coalesces queued states and serializes calls instead of overlapping", async () => {
  const shown: string[] = [];
  const finish: Array<() => void> = [];
  const dispatcher = new ToastDispatcher(async () => async (_ctx, options) => {
    shown.push(options.message); await new Promise<void>((resolve) => finish.push(resolve));
  });
  dispatcher.bind({ mode: "tui", ui: {} }, {});
  dispatcher.push({ key: "a", message: "first", variant: "info" });
  await tick();
  dispatcher.push({ key: "b", message: "connecting", variant: "info" });
  dispatcher.push({ key: "b", message: "connected", variant: "success" });
  assert.deepEqual(shown, ["first"]);
  finish.shift()!(); await tick();
  assert.deepEqual(shown, ["first", "connected"]);
  finish.shift()!(); await tick(); dispatcher.dispose();
});

test("headless/rpc toasts never create UI or load the package", async () => {
  let calls = 0;
  const dispatcher = new ToastDispatcher(async () => { calls++; return async () => {}; });
  for (const mode of ["rpc", "print", "json"]) {
    dispatcher.bind({ mode }, {});
    dispatcher.push({ key: "a", message: "hidden", variant: "info" });
  }
  await tick(); assert.equal(calls, 0); dispatcher.dispose();
});

test("context toast checks follow lifecycle events without idle polling", (t) => {
  const interval = t.mock.method(globalThis, "setInterval");
  const handlers = new Map<string, (event: unknown, ctx?: any) => void>();
  toasts({ on: (event: string, handler: any) => handlers.set(event, handler), registerCommand() {} });
  let reads = 0;
  let widget: any;
  const ctx = {
    mode: "tui", getContextUsage() { reads++; return { percent: 42 }; },
    ui: { setWidget(_name: string, factory: any) { widget = factory({}); } },
  };
  handlers.get("session_start")!({}, ctx);
  assert.equal(reads, 1);
  for (const name of ["turn_end", "agent_end", "session_tree", "session_compact", "model_select"]) handlers.get(name)!({}, ctx);
  assert.equal(reads, 6);
  widget.dispose();
  handlers.get("turn_end")!({}, ctx);
  handlers.get("session_shutdown")!({});
  handlers.get("agent_end")!({}, ctx);
  assert.equal(reads, 6);
  assert.equal(interval.mock.callCount(), 0);
});

test("actual pi-toast uses rounded theme-aware non-capturing overlays without custom prompts", async () => {
  initTheme(undefined, false);
  const api = await loadToastApi();
  const directory = new URL("../themes/", import.meta.url).pathname;
  for (const name of ["catppuccin-neutral-mocha", "catppuccin-neutral-latte"]) {
    let theme = loadThemeFromPath(join(directory, name + ".json"), "truecolor");
    let component: any;
    let options: any;
    let renders = 0;
    let hides = 0;
    const tui = {
      showOverlay(value: any, settings: any) { component = value; options = settings; return { hide() { hides++; } }; },
      requestRender() { renders++; },
    };
    const dispatcher = new ToastDispatcher(async () => api);
    dispatcher.bind({ mode: "tui", ui: { get theme() { return theme; }, custom() { throw new Error("must not enter modal/prompt lifecycle"); } } }, tui);
    dispatcher.push({ key: "lsp", message: `${TOAST_ICONS.lsp}LSP attached`, variant: "success" });
    await tick();
    assert.equal(options.nonCapturing, true);
    assert.equal(options.anchor, "top-right");
    // Move animation to hold using the real animation callback, then inspect.
    await new Promise((resolve) => setTimeout(resolve, 210));
    const lines = component.render(64).map(stripTerminalSequences);
    assert.match(lines[0], /^╭─+╮$/);
    assert.ok(lines[1].includes(`${TOAST_ICONS.lsp}LSP attached`));
    assert.match(lines[2], /^╰─+╯$/);
    assert.doesNotMatch(lines[1], /ℹ|✓|⚠|✕/);
    for (const width of [1, 2, 10, 24, 64]) assert.ok(component.render(width).every((line: string) => visibleWidth(line) <= width));
    theme = loadThemeFromPath(join(directory, name.includes("mocha") ? "catppuccin-neutral-latte.json" : "catppuccin-neutral-mocha.json"), "truecolor");
    component.invalidate(); assert.ok(component.render(64).join("").includes(theme.getFgAnsi("success")));
    dispatcher.dispose();
    const atDispose = renders;
    await tick(); assert.equal(renders, atDispose); assert.equal(hides, 1);
    assert.deepEqual(component.render(64), []);
  }
});


for (const Renderer of [TuiMainScreen, TuiAltScreen]) test(`real ${Renderer.name} keeps typing/Esc/navigation focus with a toast above editor or modal`, async () => {
  const terminal: any = { columns: 120, rows: 40, write() {}, hideCursor() {}, showCursor() {} };
  const tui: any = new Renderer(terminal);
  const editorKeys: string[] = [];
  const modalKeys: string[] = [];
  const editor = { render: () => ["editor"], handleInput: (data: string) => editorKeys.push(data) };
  const modal = { render: () => ["modal"], handleInput: (data: string) => modalKeys.push(data) };
  let finish: any;
  const dispatcher = new ToastDispatcher(async () => async (ctx, options) => {
    await ctx.ui.custom((_tui: any, _theme: any, _keys: any, done: any) => {
      finish = done;
      return { render: () => [options.message], invalidate() {} };
    }, { overlayOptions: { anchor: "top-right", width: 40 } });
  });
  dispatcher.bind({ mode: "tui", ui: { theme: {} } }, tui);
  try {
    tui.setFocus(editor);
    dispatcher.push({ key: "1", message: "toast", variant: "info" });
    await tick();
    assert.equal(tui.getFocusedComponent(), editor);
    for (const key of ["hello", "\x1b", "\x1b[A"]) tui.handleTerminalInput(key);
    assert.deepEqual(editorKeys, ["hello", "\x1b", "\x1b[A"]);
    finish(); await tick();
    const modalHandle = tui.showOverlay(modal, { anchor: "center", width: 40 });
    assert.equal(tui.getFocusedComponent(), modal);
    dispatcher.push({ key: "2", message: "second toast", variant: "info" });
    await tick();
    tui.handleTerminalInput("choice");
    assert.equal(tui.getFocusedComponent(), modal);
    assert.deepEqual(modalKeys, ["choice"]);
    dispatcher.dispose(); await tick();
    assert.equal(tui.getFocusedComponent(), modal);
    modalHandle.hide();
    assert.equal(tui.getFocusedComponent(), editor);
  } finally { dispatcher.dispose(); }
});
