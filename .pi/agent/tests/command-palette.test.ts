import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, TUI_KEYBINDINGS, visibleWidth } from "@earendil-works/pi-tui";

import commandPalette, {
  activateFavoriteModel,
  CommandPaletteComponent,
  paletteLayout,
  executeSessionSplit,
  FAVORITE_MODELS,
  favoriteModelLabel,
  filterPaletteItems,
  fuzzyScore,
  PALETTE_ITEMS,
  preferredRoleGuidance,
  preserveOriginalSession,
  readPreferredSubagentRole,
  resolveFavoriteModels,
  savePreferredSubagentRole,
  SPLIT_SESSION_ACTIONS,
  SplitSessionPickerComponent,
  switchSession,
  SUBAGENT_ROLES,
  SubagentExplanationComponent,
  toggleLspServer,
} from "../extensions/command-palette.ts";
import sidebar from "../extensions/sidebar.ts";
import { EVENTS } from "../lib/contracts/events.ts";

const items = [
  { id: "switch", label: "Switch session", description: "Resume another session", category: "SESSION" },
  { id: "mcp", label: "Manage MCP servers", description: "Connect or disable tools", category: "TOOLS" },
  { id: "quit", label: "Quit Pi", description: "Close the application", category: "SYSTEM" },
];

test("fuzzy filtering matches labels, descriptions, and subsequences", () => {
  assert.deepEqual(filterPaletteItems("switch", items).map((item) => item.id), ["switch"]);
  assert.deepEqual(filterPaletteItems("disable", items).map((item) => item.id), ["mcp"]);
  assert.deepEqual(filterPaletteItems("mcp srv", items).map((item) => item.id), ["mcp"]);
  assert.equal(fuzzyScore("unmatched", items[0]), null);
});

test("picker retains distinct category colors, including in the selected row", () => {
  const theme = {
    fg: (token: string, text: string) => `\x1b[${["mdLink", "accent", "success", "warning", "error", "bashMode", "thinkingMedium", "thinkingXhigh"].indexOf(token) + 30}m${text}\x1b[39m`,
    bg: (_token: string, text: string) => `\x1b[47m${text}\x1b[49m`,
    bold: (text: string) => text, inverse: (text: string) => text,
  };
  const categories = [...new Set(PALETTE_ITEMS.map((item) => item.category))];
  const choices = categories.map((category) => ({ id: category, label: `Test ${category}`, category, description: "Preview text only" }));
  const picker = new CommandPaletteComponent(choices, theme, {}, () => {});
  const rows = picker.render(45);
  const categoryTokens = categories.map((category, i) => rows[5 + i].match(new RegExp(`\\x1b\\[(\\d+)m${category} +\\x1b\\[39m|\\x1b\\[(\\d+)m${category}\\x1b\\[39m`))?.slice(1).find(Boolean));
  assert.equal(new Set(categoryTokens).size, categories.length);
  assert.ok(categoryTokens.every(Boolean));
  assert.doesNotMatch(rows.join("\n"), /Preview text only|\[SESSION\]/);
  assert.ok(rows.every((line) => visibleWidth(line) === 45));
  assert.match(rows[5], /\x1b\[47m/);
});

test("preview follows selection, wraps by terminal columns, and shrinks to fit", () => {
  const theme = { fg: (_token: string, text: string) => text, inverse: (text: string) => text, bold: (text: string) => text, bg: (_token: string, text: string) => text };
  const long = "Wide 描述 wraps across several lines without overflowing the popup border.";
  const picker = new CommandPaletteComponent([
    { id: "long", label: "Long description", category: "CHAT", description: long },
    { id: "short", label: "Short description", category: "SYSTEM", description: "Short detail" },
  ], theme, { matches: (data: string, key: string) => data === key }, () => {});
  const first = picker.renderPreview(27);
  assert.equal(picker.selectedRow(10), 5);
  assert.ok(first.every((line) => visibleWidth(line) === 27));
  assert.ok(first.map((line) => line.slice(1, -1).trim()).join(" ").includes(long));
  picker.handleInput("tui.select.down");
  assert.equal(picker.selectedRow(10), 6);
  const next = picker.renderPreview(27);
  assert.ok(next.length < first.length);
  assert.match(next.join("\n"), /Short detail/);
  assert.doesNotMatch(next.join("\n"), /Short description/);
  assert.ok(picker.render(27, 10, 8).slice(-next.length).includes(next[2]));
  picker.handleInput("no-match");
  assert.deepEqual(picker.renderPreview(27), []);
});

test("main palette keeps room for three columns and centers with its preview", () => {
  for (const columns of [106, 120, 180]) {
    const { pickerWidth, pickerCol, previewWidth, previewCol } = paletteLayout(columns);
    assert.ok(previewWidth > 0);
    assert.equal(previewCol - pickerCol - pickerWidth, 1);
    assert.ok(Math.abs(pickerCol - (columns - previewCol - previewWidth)) <= 1);
  }
  assert.equal(paletteLayout(120).pickerWidth, 72);
  assert.ok(paletteLayout(120).previewWidth >= 31);
  assert.equal(paletteLayout(60).previewWidth, 0);
  assert.equal(paletteLayout(60).pickerWidth, 58);
  assert.equal(paletteLayout(120, false, false).pickerWidth, 54);
});

test("command, category and binding columns stay aligned through filtering and resize", () => {
  const theme = { fg: (_token: string, text: string) => text, inverse: (text: string) => text, bold: (text: string) => text, bg: (_token: string, text: string) => text };
  const keybindings = new KeybindingsManager({
    ...TUI_KEYBINDINGS,
    "app.editor.external": { defaultKeys: "ctrl+g", description: "Open editor" },
    "app.model.select": { defaultKeys: "ctrl+l", description: "Choose model" },
  }, {
    "app.editor.external": ["ctrl+e", "shift+f4"],
    "app.model.select": [],
  });
  const choices = ["editor.open", "sidebar.toggle", "model.choose", "session.new"].map((id) => PALETTE_ITEMS.find((item) => item.id === id)!);
  for (const width of [72, 43, 34]) {
    const picker = new CommandPaletteComponent(choices, theme, keybindings, () => {});
    const rows = picker.render(width).slice(5, 9).map(stripVTControlCharacters);
    assert.ok(rows.every((line) => visibleWidth(line) === width));
    const category = rows[0].indexOf("CHAT");
    assert.equal(rows[1].indexOf("VIEW"), category);
    assert.equal(rows[2].indexOf("MODEL"), category);
    const shortcut = rows[0].indexOf("Ctrl+");
    assert.ok(shortcut > category);
    assert.equal(rows[1].indexOf("Ctrl+"), shortcut);
    assert.match(rows[2], /MODEL +│$/);
    assert.match(rows[3], /SESSION +│$/);
    if (width === 72) assert.match(rows[0], /Ctrl\+E \/ Shift\+F4/);
    picker.handleInput("sidebar");
    const filtered = stripVTControlCharacters(picker.render(width)[5]);
    assert.equal(filtered.indexOf("VIEW"), category);
    assert.equal(filtered.indexOf("Ctrl+"), shortcut);
  }
});

test("session picker is wider and keeps its preview on screen when resizing", () => {
  let previousWidth = 0;
  for (const columns of [40, 85, 100, 123, 124, 140, 180]) {
    const layout = paletteLayout(columns, true);
    assert.ok(layout.pickerWidth >= previousWidth);
    const right = layout.previewWidth ? layout.previewCol + layout.previewWidth : layout.pickerCol + layout.pickerWidth;
    assert.ok(Math.abs(layout.pickerCol - (columns - right)) <= 1);
    previousWidth = layout.pickerWidth;
  }
  assert.equal(paletteLayout(85, true).pickerWidth, 83);
  assert.equal(paletteLayout(85, true).previewWidth, 0);
  assert.equal(paletteLayout(140, true).pickerWidth, 90);
  assert.ok(paletteLayout(140, true).previewWidth > 0);
});

test("session picker wraps titles, keeps selection and preview aligned, and respects the row budget", () => {
  const theme = { fg: (_token: string, text: string) => text, inverse: (text: string) => text, bold: (text: string) => text, bg: (_token: string, text: string) => text };
  const long = "An unusually long session title with 描述 and a searchable ending";
  const choices = [
    { id: "long", label: long, description: "12 messages · just now", category: "SESSION" },
    { id: "short", label: "Short session", description: "2 messages · 1h ago", category: "SESSION" },
  ];
  const selected: unknown[] = [];
  const picker = new CommandPaletteComponent(choices, theme, { matches: (data: string, key: string) => data === key }, (item) => selected.push(item), "Switch session", true);
  const rows = picker.render(32, 5);
  const text = (lines: string[]) => lines.map((line) => line.slice(1, -1).trim().replace(/^› /, "")).filter(Boolean);
  assert.ok(rows.every((line) => visibleWidth(line) === 32));
  assert.ok(text(rows.slice(5, -3)).join(" ").includes(long));
  const preview = text(picker.renderPreview(32)).slice(1, -1);
  assert.equal(preview.at(-1), choices[0].description);
  assert.equal(preview.slice(0, -1).join(" "), long);
  assert.equal(picker.render(32, 1).length, 9);
  assert.match(picker.render(32, 1)[5], /…/);
  picker.handleInput("tui.select.down");
  assert.match(picker.render(32, 5)[picker.selectedRow(5, 32)], /› Short session/);
  assert.ok(picker.selectedRow(5, 32) > 6);
  picker.handleInput("tui.select.confirm");
  picker.handleInput("searchable ending");
  picker.handleInput("tui.select.confirm");
  assert.deepEqual(selected, [choices[1], choices[0]]);
});

test("palette exposes side questions without changing main context", () => {
  const item = PALETTE_ITEMS.find((candidate) => candidate.id === "conversation.btw");
  assert.deepEqual(item, {
    id: "conversation.btw",
    label: "Ask a side question",
    description: "Ask a side question using the current conversation as background. Pi shows the answer in chat but leaves it out of the context used for later replies.",
    category: "CHAT",
  });
});

test("palette exposes one split-session entry", () => {
  const item = PALETTE_ITEMS.find((candidate) => candidate.id === "session.split");
  assert.deepEqual(item, {
    id: "session.split",
    label: "Split session",
    description: "Start empty, fork from an earlier message, or clone the current branch. Each option opens a separate session and leaves the original saved.",
    category: "SESSION",
  });
});

test("palette exposes every distinct session workflow", () => {
  assert.deepEqual(
    PALETTE_ITEMS.filter((item) => item.id.startsWith("session.")).map((item) => item.id),
    [
      "session.new",
      "session.switch",
      "session.copy-id",
      "session.rename",
      "session.split",
      "session.prepare-handoff-doc-only",
      "session.prepare-handoff-e2e",
      "session.tree",
      "session.compact",
    ],
  );
  assert.deepEqual(SPLIT_SESSION_ACTIONS.map((action) => action.nativeCommandLabel), [
    "/new", "/fork", "/clone",
  ]);
});

test("palette exposes the read-only mode toggle", () => {
  const item = PALETTE_ITEMS.find((candidate) => candidate.id === "mode.read-only");
  assert.deepEqual(item, {
    id: "mode.read-only",
    label: "Toggle read-only mode",
    description: "Switch between normal editing and read-only mode. Turning it on blocks future edits and other mutating tool calls, but does not stop tools already running.",
    category: "MODE",
  });
});

test("palette exposes session-scoped auto-approve", () => {
  assert.deepEqual(PALETTE_ITEMS.find((candidate) => candidate.id === "security.auto-approve"), {
    id: "security.auto-approve",
    label: "Toggle auto-approve permissions",
    description: "Turn automatic approval of protected actions on or off for this session. When on, Pi skips those confirmation prompts; read-only restrictions still apply.",
    category: "MODE",
  });
});

test("palette exposes subagent selection, explanation, and fleet navigation", () => {
  assert.deepEqual(
    PALETTE_ITEMS.filter((item) => item.id.startsWith("subagent.")).map((item) => item.id),
    ["subagent.select", "subagent.explain", "subagent.fleet"],
  );
});

test("six subagent roles have distinct Catppuccin semantic colors", () => {
  assert.deepEqual(SUBAGENT_ROLES.map((role) => role.id), [
    "scout",
    "researcher",
    "worker",
    "reviewer",
    "oracle",
    "delegate",
  ]);
  assert.equal(new Set(SUBAGENT_ROLES.map((role) => role.colorToken)).size, 6);
});

test("subagent explanation is read-only and closes with q or escape", () => {
  const closed: string[] = [];
  const theme = {
    bold: (text: string) => text,
    fg: (_token: string, text: string) => text,
    style: (text: string) => text,
  };
  const keybindings = { matches: (data: string, action: string) => data === "esc" && action === "tui.select.cancel" };
  const component = new SubagentExplanationComponent(theme, keybindings, () => closed.push("closed"));
  const rendered = component.render(88).join("\n");
  for (const role of SUBAGENT_ROLES) assert.match(rendered, new RegExp(role.id));
  assert.match(rendered, /Read: yes/);
  component.handleInput("q");
  component.handleInput("esc");
  assert.deepEqual(closed, ["closed", "closed"]);
});

test("wide split-session picker explains history behavior and selects a mode", () => {
  const selected: unknown[] = [];
  const theme = {
    bold: (text: string) => text,
    fg: (_token: string, text: string) => text,
    style: (text: string) => text,
  };
  const keybindings = {
    matches(data: string, action: string) {
      return (data === "esc" && action === "tui.select.cancel")
        || (data === "enter" && action === "tui.select.confirm")
        || (data === "up" && action === "tui.select.up")
        || (data === "down" && action === "tui.select.down");
    },
  };
  const component = new SplitSessionPickerComponent(theme, keybindings, (action) => selected.push(action));
  const rendered = component.render(120).join("\n");
  for (const action of SPLIT_SESSION_ACTIONS) {
    assert.match(rendered, new RegExp(action.label));
    assert.match(rendered, new RegExp(action.nativeCommandLabel.replace("/", "\\/")));
  }
  assert.match(rendered, /complete active branch/);
  assert.doesNotMatch(rendered, /handoff/i);
  assert.ok(rendered.split("\n")[0].length >= 104);
  component.handleInput("down");
  component.handleInput("down");
  component.handleInput("enter");
  assert.equal((selected[0] as any).id, "clone");
});

test("preferred subagent persistence preserves unrelated appearance settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-subagent-role-"));
  const configPath = join(directory, "appearance.json");
  await writeFile(configPath, `${JSON.stringify({ compactTools: false, subagentRole: "scout" }, null, 2)}\n`);
  assert.equal(await readPreferredSubagentRole(configPath), "scout");
  await savePreferredSubagentRole("oracle", configPath);
  assert.deepEqual(JSON.parse(await readFile(configPath, "utf8")), {
    compactTools: false,
    subagentRole: "oracle",
  });
});

test("preferred-role guidance is ephemeral system-prompt context", () => {
  assert.match(preferredRoleGuidance("oracle"), /preferred role is `oracle`/i);
});

test("ctrl+p dispatches only the palette command to obtain command context", async () => {
  const commands: string[] = [];
  const shortcuts = new Map<string, any>();
  const sent: Array<{ content: string; options: unknown }> = [];
  const pi = {
    registerCommand(name: string) { commands.push(name); },
    registerShortcut(name: string, options: any) { shortcuts.set(name, options); },
    sendUserMessage(content: string, options: unknown) { sent.push({ content, options }); },
  };

  commandPalette(pi);
  assert.deepEqual(commands, ["palette"]);
  assert.deepEqual([...shortcuts.keys()], ["ctrl+p"]);
  await shortcuts.get("ctrl+p").handler({});
  assert.deepEqual(sent, [{ content: "/palette", options: { expandPromptTemplates: true } }]);
});

test("busy favorite-model selection calls the model API without sending chat text", async () => {
  let paletteCommand: any;
  const selectedModels: any[] = [];
  let customCall = 0;
  const model = { provider: "opencode", id: "big-pickle" };
  const pi = {
    events: { emit() {} },
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    async setModel(value: any) { selectedModels.push(value); return true; },
    sendUserMessage() { throw new Error("favorite selection must not send chat text"); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => false,
    model: { provider: "openai", id: "gpt-6.1-sol" },
    modelRegistry: {
      find(provider: string, id: string) {
        return provider === model.provider && id === model.id ? model : undefined;
      },
    },
    ui: {
      notify() {},
      async custom(factory: any) {
        const query = customCall++ === 0 ? "favorite models" : "opencode pickle";
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return data === "enter" && action === "tui.select.confirm";
            },
          },
          (item: any) => { selected = item; },
        );
        component.handleInput(query);
        component.handleInput("enter");
        return selected;
      },
    },
  });

  assert.deepEqual(selectedModels, [model]);
});

test("copy session ID uses the full live ID without waiting for idle", async () => {
  const { copySessionId } = await import("../lib/sessions/operations.ts");
  const id = "26342fb9-2d01-40be-8620-9194c3a982ba";
  const notices: string[] = [];
  const ctx: any = { isIdle: () => false, sessionManager: { getSessionId: () => id },
    ui: { notify: (message: string) => notices.push(message) } };
  const copied: string[] = [];
  await copySessionId(ctx, async text => { copied.push(text); });
  assert.deepEqual(copied, [id]);
  await copySessionId(ctx, async () => { throw new Error("unavailable"); });
  assert.deepEqual(notices, ["Session ID copied", "Unable to copy session ID"]);
});

test("busy palette runs safe actions directly and confirms disruptive actions before doing anything", async () => {
  let paletteCommand: any;
  const calls: string[] = [];
  let idle = false;
  commandPalette({
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage(content: string, options: unknown) {
      assert.deepEqual(options, { expandPromptTemplates: true });
      calls.push(content);
    },
  });

  async function select(id: string, answer?: "yes" | "no") {
    calls.length = 0;
    idle = false;
    await paletteCommand.handler("", {
      mode: "tui",
      isIdle: () => idle,
      abort() { calls.push("abort"); },
      sessionManager: { getSessionId() { calls.push("get ID"); return ""; } },
      async waitForIdle() { calls.push("wait"); idle = true; },
      async newSession() { calls.push("new"); },
      async reload() { calls.push("reload"); },
      compact() { calls.push("compact"); },
      shutdown() { calls.push("quit"); },
      ui: {
        notify: id === "session.copy-id" ? (message: string) => calls.push(message) : assert.fail,
        custom: async () => PALETTE_ITEMS.find((item) => item.id === id),
        async select(message: string, options: string[]) {
          assert.match(message, /current/);
          assert.deepEqual(options, ["No, cancel", "Yes, proceed"]);
          calls.push("confirm");
          return answer === "yes" ? options[1] : answer === "no" ? options[0] : undefined;
        },
      },
    });
    return calls.slice();
  }

  assert.deepEqual(await select("session.copy-id"), ["get ID", "No session ID available"]);
  assert.deepEqual(await select("subagent.fleet"), ["/subagents-fleet"]);
  for (const [id, steps] of [
    ["session.new", ["new"]],
    ["session.prepare-handoff-doc-only", ["wait", "/prepare-handoff-doc-only"]],
    ["session.prepare-handoff-e2e", ["wait", "/prepare-handoff-e2e"]],
    ["session.compact", ["abort", "wait", "compact"]],
    ["runtime.reload", ["abort", "wait", "reload"]],
    ["mcp.manage", ["/mcp"]],
    ["app.quit", ["quit"]],
  ] as const) {
    assert.deepEqual(await select(id, "no"), ["confirm"], id);
    assert.deepEqual(await select(id), ["confirm"], id);
    assert.deepEqual(await select(id, "yes"), ["confirm", ...steps], id);
  }
});

test("local palette actions use events instead of slash commands", async () => {
  let paletteCommand: any;
  const emitted: Array<{ name: string; data: any }> = [];
  const pi = {
    events: { emit(name: string, data: any) { emitted.push({ name, data }); } },
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("local palette actions must not send chat text"); },
  };
  commandPalette(pi);
  const ctx = {
    mode: "tui",
    isIdle: () => true,
    ui: {
      notify() {},
      async custom(factory: any) {
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return data === "enter" && action === "tui.select.confirm";
            },
          },
          (item: any) => { selected = item; },
        );
        component.handleInput("toggle read-only mode");
        component.handleInput("enter");
        return selected;
      },
    },
  };
  await paletteCommand.handler("", ctx);
  assert.equal(emitted[0]?.name, "local-read-only/toggle/v1");
  assert.equal(emitted[0]?.data.ctx, ctx);
});

test("Watcher Fleet uses the same action naming as Subagent Fleet and opens while busy without sending a command", async () => {
  assert.deepEqual(PALETTE_ITEMS.filter(item => ["subagent.fleet", "watcher.fleet"].includes(item.id)).map(item => item.label), ["Open Subagent Fleet", "Open Watcher Fleet"]);
  let paletteCommand: any;
  let opened = false;
  const ctx = {
    mode: "tui",
    isIdle: () => false,
    ui: { notify: assert.fail, custom: async () => PALETTE_ITEMS.find(item => item.id === "watcher.fleet") },
  };
  commandPalette({
    registerCommand(_name: string, options: any) { paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage: assert.fail,
    events: { emit(name: string, request: any) {
      assert.equal(name, "local-live-work/open-watchers/v1");
      assert.equal(request.ctx, ctx);
      request.result = Promise.resolve().then(() => { opened = true; });
    } },
  });
  await paletteCommand.handler("", ctx);
  assert.equal(opened, true);
});

test("Rename session prefills the editable current title and ignores cancel, blank and unchanged submissions", async () => {
  let paletteCommand: any;
  let currentName: string | undefined = "Current session title";
  const renamed: string[] = [];
  const prefills: string[] = [];
  commandPalette({
    registerCommand(_name: string, options: any) { paletteCommand = options; },
    registerShortcut() {},
    getSessionName: () => currentName,
    setSessionName(name: string) { renamed.push(name); currentName = name; },
  });

  async function rename(response?: string) {
    await paletteCommand.handler("", {
      mode: "tui",
      isIdle: () => false,
      ui: {
        custom: async () => PALETTE_ITEMS.find((item) => item.id === "session.rename"),
        editor: async (title: string, prefill: string) => {
          assert.equal(title, "Rename session");
          prefills.push(prefill);
          return response;
        },
      },
    });
  }

  await rename();
  await rename("  ");
  await rename("Current session title");
  await rename("  Edited session title  ");
  await rename();
  currentName = undefined;
  await rename("First title");
  assert.deepEqual(prefills, [...Array(4).fill("Current session title"), "Edited session title", ""]);
  assert.deepEqual(renamed, ["Edited session title", "First title"]);
});

test("end-to-end handoff palette action dispatches its registered command", async () => {
  let paletteCommand: any;
  const sent: string[] = [];
  commandPalette({
    registerCommand(_name: string, options: any) { paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage(message: string) { sent.push(message); },
  });
  await paletteCommand.handler("", {
    mode: "tui", isIdle: () => true,
    ui: { custom: async () => PALETTE_ITEMS.find((item) => item.id === "session.prepare-handoff-e2e") },
  });
  assert.deepEqual(sent, ["/prepare-handoff-e2e"]);
});

test("Open Editor invokes the native prompt action after the palette closes", async () => {
  let paletteCommand: any;
  let opens = 0;
  let focused: unknown;
  const editor = {
    actionHandlers: new Map([["app.editor.external", () => { opens += 1; }]]),
  };
  commandPalette({
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { assert.fail("Open Editor must not submit the draft"); },
  });

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => false,
    ui: {
      notify(message: string) { assert.fail(message); },
      async custom(factory: any) {
        let selected: any;
        const overlay = factory(
          { requestRender() {}, getFocusedComponent: () => focused },
          {},
          { matches: (data: string, action: string) => data === "enter" && action === "tui.select.confirm" },
          (item: any) => { selected = item; },
        );
        focused = overlay;
        overlay.handleInput("open editor");
        overlay.handleInput("enter");
        assert.equal(selected?.label, "Open Editor");
        assert.equal(opens, 0);
        focused = editor;
        return selected;
      },
    },
  });
  assert.equal(opens, 1);
});

for (const [label, expectedCall] of [
  ["Choose model", "app.model.select"],
  ["Model thinking mode", "/thinking"],
]) {
  test(`${label} opens the native picker without losing the draft`, async () => {
    let paletteCommand: any;
    let draft = "keep this unsent draft";
    const calls: string[] = [];
    const editor = {
      actionHandlers: new Map([["app.model.select", () => calls.push("app.model.select")]]),
      onSubmit: (text: string) => { calls.push(text); draft = ""; },
      getText: () => draft,
      setText: (text: string) => { draft = text; },
    };
    let focused: unknown;
    commandPalette({
      registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
      registerShortcut() {},
      sendUserMessage() { assert.fail("native pickers must not send chat text"); },
    });

    await paletteCommand.handler("", {
      mode: "tui",
      isIdle: () => false,
      ui: {
        notify(message: string) { assert.fail(message); },
        async custom(factory: any) {
          let selected: any;
          const overlay = factory(
            { requestRender() {}, getFocusedComponent: () => focused },
            {},
            { matches: (data: string, action: string) => data === "enter" && action === "tui.select.confirm" },
            (item: any) => { selected = item; },
          );
          focused = overlay;
          overlay.handleInput(label.toLowerCase());
          overlay.handleInput("enter");
          assert.equal(selected?.label, label);
          assert.deepEqual(calls, []);
          focused = editor;
          return selected;
        },
      },
    });
    assert.deepEqual(calls, [expectedCall]);
    assert.equal(draft, "keep this unsent draft");
  });
}

test("split-session picker starts an empty native session", async () => {
  let paletteCommand: any;
  let customCalls = 0;
  let newSessions = 0;
  const pi = {
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("empty split should use command context"); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => true,
    ui: {
      notify() {},
      async custom(factory: any) {
        const call = customCalls++;
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return data === "enter" && action === "tui.select.confirm";
            },
          },
          (item: any) => { selected = item; },
        );
        if (call === 0) component.handleInput("split session");
        component.handleInput("enter");
        return selected;
      },
    },
    async newSession() { newSessions += 1; return { cancelled: false }; },
  });

  assert.equal(newSessions, 1);
});

test("clone split uses ctx.fork at the current leaf without chat dispatch", async () => {
  let paletteCommand: any;
  const forks: Array<{ id: string; options: unknown }> = [];
  let customCalls = 0;
  const pi = {
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("clone must not dispatch chat text"); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => true,
    ui: {
      notify() {},
      async custom(factory: any) {
        const call = customCalls++;
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return (data === "enter" && action === "tui.select.confirm")
                || (data === "down" && action === "tui.select.down");
            },
          },
          (item: any) => { selected = item; },
        );
        if (call === 0) component.handleInput("split session");
        else {
          component.handleInput("down");
          component.handleInput("down");
        }
        component.handleInput("enter");
        return selected;
      },
    },
    sessionManager: { getLeafId: () => "leaf-42" },
    async fork(id: string, options: unknown) { forks.push({ id, options }); return { cancelled: false }; },
  });

  assert.deepEqual(forks, [{ id: "leaf-42", options: { position: "at" } }]);
});

test("every split category preserves the original session byte-for-byte", async (t) => {
  const state = await mkdtemp(join(tmpdir(), "pi-split-state-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  for (const action of SPLIT_SESSION_ACTIONS) {
    const directory = await mkdtemp(join(state, `pi-split-${action.id}-`));
    const originalPath = join(directory, "original.jsonl");
    const targetPath = join(directory, `${action.id}.jsonl`);
    const original = `${JSON.stringify({ type: "session", id: "original" })}\n${JSON.stringify({ type: "message", id: "user-1", message: { role: "user", content: [{ type: "text", text: "Keep me" }] } })}\n`;
    await writeFile(originalPath, original);

    const createTarget = async () => {
      await writeFile(targetPath, `${JSON.stringify({ type: "session", id: action.id, parentSession: originalPath })}\n`);
      return { cancelled: false };
    };
    const ctx: any = {
      mode: "tui",
      sessionManager: {
        getSessionFile: () => originalPath,
        getLeafId: () => "user-1",
        getBranch: () => [{
          id: "user-1", type: "message", timestamp: new Date().toISOString(),
          message: { role: "user", content: [{ type: "text", text: "Keep me" }] },
        }],
      },
      async newSession(options?: any) {
        const result = await createTarget();
        await options?.withSession?.({
          ui: { setEditorText() {}, notify() {} },
        });
        return result;
      },
      async fork() { return createTarget(); },
      ui: {
        notify() {},
        async custom(factory: any) {
          let selected: any;
          const component = factory(
            { requestRender() {} },
            {},
            { matches: (data: string, command: string) => data === "enter" && command === "tui.select.confirm" },
            (item: any) => { selected = item; },
          );
          component.handleInput("enter");
          return selected;
        },
      },
    };

    await executeSessionSplit(ctx, action);

    assert.equal(await readFile(originalPath, "utf8"), original, `${action.id} changed the original session`);
    assert.notEqual(targetPath, originalPath);
    assert.match(await readFile(targetPath, "utf8"), new RegExp(`"id":"${action.id}"`));
  }
});

test("Pi's native session manager gives every split category a distinct file", async () => {
  for (const action of SPLIT_SESSION_ACTIONS) {
    const directory = await mkdtemp(join(tmpdir(), `pi-native-split-${action.id}-`));
    const source = SessionManager.create(directory, directory);
    const leafId = source.appendMessage({
      role: "user",
      content: [{ type: "text", text: "Original conversation" }],
      timestamp: Date.now(),
    });
    const originalPath = source.getSessionFile()!;
    const original = await readFile(originalPath);

    let targetPath: string;
    if (action.id === "clone") {
      const clone = SessionManager.open(originalPath, directory);
      targetPath = clone.createBranchedSession(leafId)!;
    } else {
      const target = SessionManager.create(directory, directory, { parentSession: originalPath });
      target.appendMessage({
        role: "user",
        content: [{ type: "text", text: `${action.id} session` }],
        timestamp: Date.now(),
      });
      targetPath = target.getSessionFile()!;
    }

    assert.notEqual(targetPath, originalPath, `${action.id} reused the original session path`);
    assert.deepEqual(await readFile(originalPath), original, `${action.id} changed the original session bytes`);
    assert.match(await readFile(targetPath, "utf8"), new RegExp(`"parentSession":"${originalPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  }
});

test("split preservation restores and rejects an overwritten original session", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-split-overwrite-"));
  const originalPath = join(directory, "original.jsonl");
  const original = "original session bytes\n";
  const notices: string[] = [];
  await writeFile(originalPath, original);

  await assert.rejects(
    preserveOriginalSession({
      sessionManager: { getSessionFile: () => originalPath },
      ui: { notify(message: string) { notices.push(message); } },
    }, async () => {
      await writeFile(originalPath, "replacement session\n");
    }),
    /attempted to overwrite the original session/,
  );

  assert.equal(await readFile(originalPath, "utf8"), original);
  assert.match(notices.at(-1) ?? "", /attempted to overwrite/);
});

test("busy clone waits for confirmation and uses the leaf after the response settles", async () => {
  let allow = false;
  let idle = false;
  const steps: string[] = [];
  const ctx = {
    isIdle: () => idle,
    abort() { steps.push("abort"); },
    async waitForIdle() { steps.push("wait"); idle = true; },
    sessionManager: { getLeafId: () => idle ? "final-leaf" : "streaming-leaf" },
    async fork(id: string) { steps.push(`fork:${id}`); },
    ui: { async select(_title: string, options: string[]) { return options[allow ? 1 : 0]; } },
  };
  await executeSessionSplit(ctx, SPLIT_SESSION_ACTIONS[2]);
  assert.deepEqual(steps, []);
  allow = true;
  await executeSessionSplit(ctx, SPLIT_SESSION_ACTIONS[2]);
  assert.deepEqual(steps, ["abort", "wait", "fork:final-leaf"]);
});

test("busy session switching waits for Yes after choosing a destination", async () => {
  const switched: string[] = [];
  let allow = false;
  const ctx = {
    mode: "tui",
    cwd: "/repo",
    isIdle: () => false,
    sessionManager: { getSessionDir: () => "/sessions", getSessionFile: () => "/sessions/current.jsonl" },
    async switchSession(path: string) { switched.push(path); return { cancelled: false }; },
    ui: {
      async select(message: string, options: string[]) {
        assert.match(message, /stop the current operation/);
        return options[allow ? 1 : 0];
      },
      async custom(factory: any) {
        let selected: any;
        const component = factory(
          { requestRender() {} }, {},
          { matches: (data: string, action: string) => data === "enter" && action === "tui.select.confirm" },
          (item: any) => { selected = item; },
        );
        component.handleInput("enter");
        return selected;
      },
    },
  };
  const sessions = [{ path: "/sessions/other.jsonl", name: "Other", messageCount: 4, modified: new Date() }];
  await switchSession(ctx, sessions);
  assert.deepEqual(switched, []);
  allow = true;
  await switchSession(ctx, sessions);
  assert.deepEqual(switched, ["/sessions/other.jsonl"]);
});

test("busy tree browsing is safe; only a confirmed jump stops the active operation", async () => {
  let paletteCommand: any;
  commandPalette({
    registerCommand(name: string, command: any) { if (name === "palette") paletteCommand = command; },
    registerShortcut() {},
  });
  const steps: string[] = [];
  let idle = false;
  let destination: string | undefined;
  let allow = false;
  const ctx = {
    mode: "tui",
    isIdle: () => idle,
    abort() { steps.push("abort"); },
    async waitForIdle() { steps.push("wait"); idle = true; },
    async navigateTree(id: string) { steps.push(`jump:${id}`); },
    sessionManager: {
      getLeafId: () => "current",
      getTree: () => ["current", "other"].map(id => ({ entry: { id, type: "message", timestamp: 0 } })),
    },
    ui: {
      notify: assert.fail,
      async select(_title: string, options: string[]) {
        steps.push("confirm");
        return options[allow ? 1 : 0];
      },
    },
  };
  async function openTree() {
    let screens = 0;
    await paletteCommand.handler("", {
      ...ctx,
      ui: { ...ctx.ui, async custom() {
        if (screens++ === 0) return PALETTE_ITEMS.find(item => item.id === "session.tree");
        steps.push("browse");
        return destination ? { id: destination } : undefined;
      } },
    });
  }
  await openTree();
  destination = "current";
  await openTree();
  assert.deepEqual(steps, ["browse", "browse"]);
  destination = "other";
  await openTree();
  assert.deepEqual(steps.slice(2), ["browse", "confirm"]);
  allow = true;
  await openTree();
  assert.deepEqual(steps.slice(4), ["browse", "confirm", "abort", "wait", "jump:other"]);
});

test("favorite models resolve exact catalog entries without changing the catalog", () => {
  const available = new Map([
    ["opencode/big-pickle", { provider: "opencode", id: "big-pickle" }],
  ]);
  const registry = { find: (provider: string, modelId: string) => available.get(`${provider}/${modelId}`) };
  const choices = resolveFavoriteModels(registry, available.get("opencode/big-pickle"));

  assert.equal(choices.length, FAVORITE_MODELS.length);
  assert.equal(choices[0].current, true);
  assert.equal(choices[0].provider, "opencode");
  assert.equal(choices[0].model?.id, "big-pickle");
  assert.equal(choices[1].provider, "openai-codex");
  assert.equal(choices[1].modelId, "gpt-6.2-sol");
  assert.equal(choices[2].modelId, "gpt-6.1-sol");
  assert.equal(choices[2].provider, "openai-codex");
  assert.equal(choices.at(-1)?.model, undefined);
  assert.equal(available.size, 1);
});

test("favorite labels identify the provider and model as one choice", () => {
  assert.deepEqual(FAVORITE_MODELS.map(favoriteModelLabel), [
    "OpenCode / Big Pickle",
    "OpenAI Codex / GPT-6.2 Sol",
    "OpenAI Codex / GPT-6.1 Sol",
  ]);
});

test("activating a favorite changes only the current session model", async () => {
  const model = { provider: "openai-codex", id: "gpt-6.1-sol" };
  const selected: unknown[] = [];
  const notices: string[] = [];
  const pi = { async setModel(value: unknown) { selected.push(value); return true; } };
  const ctx = { ui: { notify(message: string) { notices.push(message); } } };

  const success = await activateFavoriteModel(pi, ctx, {
    provider: "openai-codex",
    modelId: "gpt-6.1-sol",
    modelLabel: "GPT-6.1 Sol",
    providerLabel: "OpenAI Codex",
    model,
    current: false,
  });

  assert.equal(success, true);
  assert.deepEqual(selected, [model]);
  assert.deepEqual(notices, ["Switched to OpenAI Codex / GPT-6.1 Sol"]);
});

test("LSP toggles persist in runtime overrides without changing the server definition", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-palette-"));
  const configPath = join(directory, "lsp.json");
  await writeFile(configPath, `${JSON.stringify({ version: 1, servers: [{ id: "gopls", enabled: true, bin: "gopls" }] }, null, 2)}\n`);

  assert.equal(await toggleLspServer(configPath, "gopls"), false);
  const disabled = JSON.parse(await readFile(join(directory, "lsp.runtime.json"), "utf8"));
  assert.deepEqual(disabled, { version: 1, enabled: { gopls: false } });
  assert.deepEqual(JSON.parse(await readFile(configPath, "utf8")).servers[0], { id: "gopls", enabled: true, bin: "gopls" });
  assert.equal(await toggleLspServer(configPath, "gopls"), true);
});


test("busy reasoning toggle emits a display event without model chat or steering", async () => {
  let paletteCommand: any;
  const emitted: Array<{ name: string; event: any }> = [];
  const ctx: any = {
    mode: "tui", isIdle: () => false,
    ui: {
      notify() {},
      async custom(factory: any) {
        let selected: any;
        const component = factory({ requestRender() {} }, {}, {
          matches(data: string, action: string) { return data === "enter" && action === "tui.select.confirm"; },
        }, (item: any) => { selected = item; });
        component.handleInput("reasoning display");
        component.handleInput("enter");
        return selected;
      },
    },
  };
  commandPalette({
    events: { emit(name: string, event: any) { emitted.push({ name, event }); } },
    registerCommand(name: string, value: any) { if (name === "palette") paletteCommand = value; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("display toggle must not queue chat"); },
    setThinkingLevel() { throw new Error("display toggle must not change reasoning effort"); },
  });
  await paletteCommand.handler("", ctx);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].name, "local-reasoning/toggle-display/v1");
  assert.equal(emitted[0].event.ctx, ctx);
});


test("the palette toggles sidebar visibility even while Pi is busy", async () => {
  const events = new EventEmitter();
  const commands = new Map<string, any>();
  const notices: string[] = [];
  const pi = {
    events,
    on() {},
    registerCommand(name: string, command: any) { commands.set(name, command); },
    registerShortcut() {},
    sendUserMessage() { assert.fail("sidebar toggle must not queue chat"); },
  };
  const ctx = {
    mode: "tui", isIdle: () => false,
    ui: {
      notify(message: string) { notices.push(message); },
      async custom(factory: any) {
        let selected: any;
        const component = factory({ requestRender() {} }, {}, {
          matches(data: string, action: string) { return data === "enter" && action === "tui.select.confirm"; },
        }, (item: any) => { selected = item; });
        component.handleInput("toggle sidebar");
        component.handleInput("enter");
        return selected;
      },
    },
  };

  sidebar(pi);
  commandPalette(pi);
  await commands.get("palette").handler("", ctx);
  await commands.get("palette").handler("", ctx);
  assert.deepEqual(notices, ["Sidebar: show", "Sidebar: hide"]);
});


test("Refresh usage dispatches a provider refresh while busy without queueing chat", async () => {
  const commands = new Map<string, any>();
  const events = new EventEmitter();
  const notices: Array<[string, string]> = [];
  commandPalette({
    events,
    registerCommand(name: string, command: any) { commands.set(name, command); },
    registerShortcut() {},
    sendUserMessage() { assert.fail("usage refresh must not queue chat"); },
  });
  assert.deepEqual([...commands.keys()], ["palette"]);
  const ctx = {
    mode: "tui", isIdle: () => false,
    waitForIdle() { assert.fail("usage refresh must not wait for the agent"); },
    ui: {
      confirm() { assert.fail("usage refresh must not prompt for confirmation"); },
      notify(message: string, level: string) { notices.push([message, level]); },
      async custom(factory: any) {
        let selected: any;
        const component = factory({ requestRender() {} }, {}, {
          matches: (data: string, action: string) => data === "enter" && action === "tui.select.confirm",
        }, (item: any) => { selected = item; });
        component.handleInput("refresh usage");
        component.handleInput("enter");
        assert.equal(selected?.category, "VIEW");
        return selected;
      },
    },
  };
  const refresh = ({ acknowledge }: { acknowledge: () => void }) => acknowledge();
  events.on(EVENTS.providerUsageRefresh, refresh);
  await commands.get("palette").handler("", ctx);
  events.off(EVENTS.providerUsageRefresh, refresh);
  await commands.get("palette").handler("", ctx);
  assert.deepEqual(notices, [
    ["Refreshing provider usage…", "info"],
    ["Usage refresh is unavailable for the active provider", "warning"],
  ]);
});


test("subagent info includes model-fit guidance and remains scrollable in short terminals", () => {
  const theme = { bold: (text: string) => text, fg: (_role: string, text: string) => text };
  const keys = { matches: (data: string, action: string) => data === action };
  const full = new SubagentExplanationComponent(theme, keys, () => {});
  const text = full.render(88).join(" ").replace(/\s+/g, " ");
  for (const role of SUBAGENT_ROLES) {
    assert.ok(role.modelGuidance.startsWith("Model fit:"), role.id);
    assert.ok(text.includes(role.modelGuidance), role.id);
  }
  assert.match(SUBAGENT_ROLES.find((role) => role.id === "scout")!.modelGuidance, /low effort/);
  const short = new SubagentExplanationComponent(theme, keys, () => {}, () => 12);
  const first = short.render(70);
  assert.ok(first.length <= 12);
  assert.match(first.at(-2)!, /scroll/);
  short.handleInput("tui.select.pageDown");
  const next = short.render(70);
  assert.notDeepEqual(next, first);
  assert.equal(next[0], first[0]);
  assert.deepEqual(short.handleMouse({ type: "wheel", wheelDelta: 1000 }), { handled: true, render: true });
  assert.match(short.render(70).join("\n"), /delegate|parent model/);
  for (const width of [8, 24, 42, 70]) assert.ok(short.render(width).every((line) => visibleWidth(line) <= width));
});

test("New session uses the same empty-session operation as /new without sending chat", async () => {
  let paletteCommand: any;
  let calls = 0;
  commandPalette({
    registerCommand(_name: string, options: any) { paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("must not send chat"); },
  });
  await paletteCommand.handler("", {
    mode: "tui", isIdle: () => true,
    newSession: async () => { calls++; return { cancelled: false }; },
    ui: { custom: async () => PALETTE_ITEMS.find((item) => item.id === "session.new") },
  });
  assert.equal(calls, 1);
});
