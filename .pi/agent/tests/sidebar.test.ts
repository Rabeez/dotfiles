import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import sidebar, {
  contextPressureToken,
  renderSidebar,
  renderTodoList,
  ResponsiveSidebarCompositor,
  shouldShowSidebar,
  wrapSidebarItem,
  wrapSidebarTitle,
} from "../extensions/sidebar.ts";
import {
  parseGitNumstat,
  parseGitStatus,
  pathsFromToolResult,
  refreshModifiedFiles,
  touchedPathsFromBranch,
} from "../lib/sidebar/modified-files.ts";
import todo from "../extensions/todo.ts";
import { renderSidebarLayout, DEFAULT_SECTIONS, FOLDER_ICON } from "../lib/sidebar/rendering.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import { Container, getCapabilities, renderImage, ScrollView, setCapabilities, stripTerminalSequences, TuiAltScreen, type Terminal, visibleWidth, VStack } from "@earendil-works/pi-tui";

test("auto visibility follows the OpenCode width threshold", () => {
  assert.equal(shouldShowSidebar(120, "auto"), false);
  assert.equal(shouldShowSidebar(121, "auto"), true);
  assert.equal(shouldShowSidebar(80, "show"), true);
  assert.equal(shouldShowSidebar(200, "hide"), false);
});

test("context pressure uses the same 60/75 thresholds as the footer", () => {
  assert.equal(contextPressureToken(null), "muted");
  assert.equal(contextPressureToken(59.9), "muted");
  assert.equal(contextPressureToken(60), "warning");
  assert.equal(contextPressureToken(74.9), "warning");
  assert.equal(contextPressureToken(75), "error");
  assert.equal(contextPressureToken(100), "error");
});

test("long session titles wrap instead of clipping with an ellipsis", () => {
  const title = "Implement responsive sidebar titles without losing the end of the session name";
  const lines = wrapSidebarTitle(title);
  assert.ok(lines.length > 1);
  assert.ok(lines.every((line) => !line.includes("…")));
  assert.ok(lines.every((line) => line.length <= 39));
  assert.equal(lines.join(" ").replace(/\s+/g, " "), title);
});

test("sidebar items wrap completely within the available width", () => {
  const content = "A long sidebar item that must remain fully visible instead of being shortened";
  const wrapped = wrapSidebarItem(content, " ○ ", 24);
  assert.ok(wrapped.length > 1);
  assert.ok(wrapped.every((line) => visibleWidth(line) <= 24));
  assert.doesNotMatch(wrapped.join(""), /…/);
  assert.equal(wrapped.map((line) => line.slice(3)).join(" ").replace(/\s+/g, " ").trim(), content);
});

test("sidebar keeps completed todos visible and expands collapsed files", () => {
  const state = {
    title: "A session with enough content to scroll",
    cwd: "/tmp/project",
    contextTokens: 0,
    contextPercent: null,
    providerUsage: ["5h:74% left (↺in 3h)", "7d:20% left (↺in 6d)", "5h:$0.00 · wk:$46.89 · mo:$47.02"],
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cost: 0,
    turns: 0,
    startedAt: Date.now(),
    lastTokensPerSecond: null,
    todos: Array.from({ length: 10 }, (_, index) => ({
      id: String(index),
      content: `Todo item ${index} with wrapped detail`,
      status: index < 4 ? "completed" as const : "pending" as const,
    })),
    modifiedFiles: Array.from({ length: 10 }, (_, index) => ({ path: `src/a/very/long/path/file-${index}.ts`, added: 1, removed: 0 })),
    mcpServers: [],
    lspServers: [],
  };
  const rendered = renderSidebar(state, 24).join("\n");
  const expanded = renderSidebar(state, 24, { files: true }).join("\n");
  const contextSection = rendered.split("Context")[1].split("Performance")[0];
  assert.match(contextSection, /5h:74% left/);
  assert.doesNotMatch(contextSection, /wk:\$|mo:\$/);
  assert.match(contextSection, /7d:20% left/);
  assert.ok(rendered.split("\n").every((line) => visibleWidth(line) <= 24));
  assert.match(rendered, /▾ Todo · 4\/10/);
  assert.match(rendered, /✓ Todo item 0/);
  assert.match(rendered, /Todo item 9/);
  assert.match(rendered, /▸ Modified Files · 10/);
  assert.doesNotMatch(rendered, /file-9\.ts/);
  assert.match(expanded, /le-9\.ts/);
  assert.match(expanded, /▾ Modified Files · 10/);
});

test("modified files show only nonzero counts and keep their colors", () => {
  const state = {
    title: "Session", cwd: "/tmp/project", contextTokens: 0, contextPercent: null,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
    cost: 0, turns: 0, startedAt: Date.now(), lastTokensPerSecond: null, todos: [],
    mcpServers: [], lspServers: [],
    modifiedFiles: [
      { path: "added", added: 3, removed: 0 },
      { path: "removed", added: 0, removed: 2 },
      { path: "mixed", added: 3, removed: 2 },
      { path: "empty", added: 0, removed: 0 },
      { path: "binary", added: null, removed: null },
    ],
  };
  assert.deepEqual(renderSidebar(state, 24, { files: true }).slice(-5), [
    " added +3", " removed −2", " mixed +3 −2", " empty", " binary",
  ]);
  const theme = { fg: (token: string, text: string) => token === "success" ? `\x1b[32m${text}\x1b[39m` : token === "error" ? `\x1b[31m${text}\x1b[39m` : text };
  const rendered = renderSidebar(state, 80, { files: true }, theme).slice(-5);
  assert.match(rendered[0], /\x1b\[32m\+3/);
  assert.match(rendered[1], /\x1b\[31m−2/);
  assert.doesNotMatch(rendered.join("\n"), /[+−-]0\b/);
});

test("todo transcript renderer shows the complete status-colored checklist", () => {
  const theme = {
    bold: (text: string) => `<bold>${text}</bold>`,
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
  };
  const rendered = renderTodoList({
    todos: [
      { id: "1", content: "Inspect renderer", status: "completed" },
      { id: "2", content: "Implement checklist", status: "in_progress" },
      { id: "3", content: "Run tests", status: "pending" },
    ],
  }, theme).render(100).join("\n");

  assert.match(rendered, /Todos.*1\/3 completed/);
  assert.match(rendered, /<success>✓<\/success>.*<dim>Inspect renderer<\/dim>/);
  assert.match(rendered, /<warning>◐<\/warning>.*Implement checklist/);
  assert.match(rendered, /<dim>○<\/dim>.*<muted>Run tests<\/muted>/);
});

test("git parsers preserve spaces and select rename destinations", () => {
  assert.deepEqual(parseGitStatus(" M src/with space.ts\0R  src/new name.ts\0src/old name.ts\0?? new file.ts\0"), [
    "src/with space.ts",
    "src/new name.ts",
    "new file.ts",
  ]);
  const numstat = "2\t1\tsrc/with space.ts\0" + "0\t0\t\0src/old name.ts\0src/new name.ts\0";
  assert.deepEqual([...parseGitNumstat(numstat)], [
    ["src/with space.ts", { added: 2, removed: 1 }],
    ["src/new name.ts", { added: 0, removed: 0 }],
  ]);
});

test("modified file tracking only returns paths attributed to the session", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-sidebar-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  try {
    git("init", "-q");
    git("config", "user.email", "sidebar@example.com");
    git("config", "user.name", "Sidebar Test");
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, "staged.txt"), "before\n");
    writeFileSync(join(root, "unstaged.txt"), "before\n");
    writeFileSync(join(root, "deleted.txt"), "gone\n");
    writeFileSync(join(root, "old name.txt"), "rename\n");
    git("add", ".");
    git("commit", "-qm", "initial");

    writeFileSync(join(root, "staged.txt"), "before\nafter\n");
    git("add", "staged.txt");
    writeFileSync(join(root, "unstaged.txt"), "changed\n");
    writeFileSync(join(root, "new file.txt"), "one\ntwo\n");
    rmSync(join(root, "deleted.txt"));
    git("mv", "old name.txt", "new name.txt");

    const files = await new Promise((resolveFiles) => refreshModifiedFiles(
      join(root, "nested"),
      new Set(["staged.txt", "new file.txt"]),
      resolveFiles,
    ));
    assert.deepEqual(files, [
      { path: "new file.txt", added: 2, removed: 0 },
      { path: "staged.txt", added: 1, removed: 0 },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("session file attribution restores successful mutations, not old snapshots or failed attempts", () => {
  const cwd = "/tmp/project";
  const call = (id: string, name: string, path: string) => ({ type: "toolCall", id, name, arguments: { path } });
  const message = (data: object) => ({ type: "message", message: data });
  const result = (toolCallId: string, toolName: string, isError = false, details?: object) =>
    message({ role: "toolResult", toolCallId, toolName, isError, details });
  const branch = [
    { type: "custom", customType: "local-sidebar-files", data: { paths: ["outside.txt"] } },
    message({ role: "assistant", content: [
      call("ok", "edit", "src/app.ts"), call("failed", "edit", "failed.ts"),
      call("missing", "edit", "missing.ts"), call("no-change", "write", "untouched.ts"),
    ] }),
    result("failed", "edit", true), result("ok", "edit"),
    result("no-change", "write", false, { _type: "noChange" }), result("bash", "bash"),
  ];
  assert.deepEqual([...touchedPathsFromBranch(branch, cwd)], [join(cwd, "src/app.ts")]);
});

test("patch attribution uses the changes that actually applied, including moves", () => {
  const result = {
    toolName: "apply_patch", isError: false,
    details: { _type: "applyPatchInfo", result: { ok: true, applied: [
      { action: "add", path: "new.ts" },
      { action: "update", path: "unchanged.ts", oldContent: "same", newContent: "same" },
      { action: "move", path: "old.ts", movePath: "renamed.ts" },
    ] } },
  };
  const cwd = "/tmp/project";
  assert.deepEqual(pathsFromToolResult(result, { changes: [{ path: "not-applied.ts" }] }, cwd),
    ["new.ts", "old.ts", "renamed.ts"].map((path) => join(cwd, path)));
  assert.deepEqual(pathsFromToolResult({ ...result, isError: true }, {}, cwd), []);
});

test("compositor installs a native scrollable layout and restores the original root", () => {
  const originalRoot = { render: () => ["main"] };
  let renders = 0;
  const terminal = {
    rows: 3,
    columns: 160,
  };
  const tui: any = {
    mode: "fullscreen",
    terminal,
    layoutRoot: originalRoot,
    setLayoutRoot(root: any) { this.layoutRoot = root; },
    requestRender() { renders += 1; },
  };
  const compositor = new ResponsiveSidebarCompositor(
    tui,
    () => Array.from({ length: 10 }, (_, index) => `sidebar ${index}`),
    () => ["cwd"],
    (columns) => shouldShowSidebar(columns, "auto"),
    (row) => row === 7,
  );

  compositor.install();
  assert.notEqual(tui.layoutRoot, originalRoot);
  assert.equal(terminal.columns, 160);
  compositor.paint();
  assert.equal(renders, 1);
  assert.deepEqual(tui.layoutRoot.children[0].render(1), [""]);
  assert.deepEqual(tui.layoutRoot.children.at(-1).render(1), [""]);
  const sidebarLayout = tui.layoutRoot.children[3];
  assert.deepEqual(sidebarLayout.children[0].render(20), [""]);
  assert.deepEqual(sidebarLayout.children.at(-1).render(20), [""]);
  const content = sidebarLayout.children[1].children[0];
  assert.equal(tui.layoutRoot.handleMouse, undefined);
  assert.equal(sidebarLayout.handleMouse, undefined);
  assert.equal(sidebarLayout.children[1].handleMouse, undefined);
  assert.equal(content.handleMouse({ type: "wheel", button: "none", wheelDelta: 3 }), undefined);
  assert.deepEqual(content.handleMouse({ type: "click", button: "left", y: 7 }), { handled: true, render: true });
  assert.equal(content.handleMouse({ type: "click", button: "left", y: 6 }), undefined);

  compositor.dispose();
  assert.equal(tui.layoutRoot, originalRoot);
});

test("fullscreen drag copies only the prompt or transcript, even across the sidebar", () => {
  let input: (data: string) => void;
  const terminal = {
    columns: 140, rows: 10,
    start(handler: typeof input) { input = handler; },
    stop() {}, write() {}, hideCursor() {}, showCursor() {},
  };
  const copy: string[] = [];
  const tui = new TuiAltScreen(terminal as unknown as Terminal, false, undefined, {
    copySelection: async (text) => { copy.push(text); return true; },
  });
  const leaf = (lines: string[]) => ({ render: () => lines, invalidate() {} });
  const prompt = new Container();
  prompt.addChild(leaf(["top", "draft first", "draft second", "bottom"]));
  const transcript = new ScrollView(leaf(["chat first", "chat second"]), { primary: true, follow: "end" });
  const original = new VStack([
    { component: transcript, basis: 0, grow: 1 },
    new VStack([{ component: prompt, minSize: 3 }]),
  ]);
  tui.setLayoutRoot(original);
  const compositor = new ResponsiveSidebarCompositor(tui, () => Array(10).fill("SIDEBAR"), () => [],
    (width) => shouldShowSidebar(width, "auto"));
  compositor.install();
  const mouse = (button: number, column: number, row: number, release = false) =>
    input(`\x1b[<${button};${column + 1};${row + 1}${release ? "m" : "M"}`);
  const rowOf = (text: string) => tui.getScreenLines().findIndex((row) => stripTerminalSequences(row).includes(text));
  tui.start();
  try {
    for (const width of [140, 100]) {
      terminal.columns = width;
      tui.renderNow(true);
      const first = rowOf("draft first");
      const second = rowOf("draft second");
      assert.ok(first >= 0 && second === first + 1);
      mouse(0, 1, first);
      mouse(32, width - 2, second);
      mouse(0, width - 2, second, true);
      assert.equal(copy.at(-1), "draft first\ndraft second");
    }
    terminal.columns = 140;
    tui.renderNow(true);
    mouse(0, 1, rowOf("chat first"));
    mouse(32, 11, rowOf("chat second"));
    mouse(0, 11, rowOf("chat second"), true);
    assert.equal(copy.at(-1), "chat first\nchat second");
  } finally {
    compositor.dispose();
    tui.stop({ preserveScreen: true });
  }
});

test("sidebar-only frames reuse the editor and chat without swallowing simultaneous input", () => {
  const terminal = { columns: 150, rows: 30, start() {}, stop() {}, write() {}, hideCursor() {}, showCursor() {} };
  const tui = new TuiAltScreen(terminal as unknown as Terminal, false);
  let chat = 0, editor = 0, sidebar = 0;
  const transcript = new ScrollView({ render: () => [`chat ${++chat}`], invalidate() {} }, { primary: true });
  tui.setLayoutRoot(new VStack([{ component: transcript, basis: 0, grow: 1 },
    { component: { render: () => [`editor ${++editor}`], invalidate() {} }, basis: 2 }]));
  const compositor = new ResponsiveSidebarCompositor(tui, () => [`sidebar ${++sidebar}`], () => [], () => true);
  compositor.install();
  tui.start();
  try {
    tui.renderNow(true);
    const initial = [chat, editor, sidebar];
    compositor.paint();
    (tui as any).doRender(); // renderNow() explicitly forces a content change
    assert.deepEqual([chat, editor, sidebar], [initial[0], initial[1], initial[2] + 1]);
    tui.requestRender();
    compositor.paint();
    (tui as any).doRender();
    assert.deepEqual([chat, editor, sidebar], [initial[0] + 1, initial[1] + 1, initial[2] + 2]);
  } finally {
    compositor.dispose();
    tui.stop({ preserveScreen: true });
  }
});

test("long Kitty scrolls keep pixels out of layout and reupload exact bytes after eviction", () => {
  const capabilities = getCapabilities();
  setCapabilities({ ...capabilities, images: "kitty" });
  let output = "";
  const terminal = { columns: 120, rows: 4, start() {}, stop() {}, write(s: string) { output += s; }, hideCursor() {}, showCursor() {} };
  const tui = new TuiAltScreen(terminal as unknown as Terminal, false);
  const images = Array.from({ length: 20 }, (_, i) => renderImage(String.fromCharCode(65 + i).repeat(65536),
    { widthPx: 100, heightPx: 100 }, { imageId: 500 + i, maxWidthCells: 8, maxHeightCells: 4, moveCursor: false })!);
  const lines = images.flatMap(image => [image.sequence, ...Array(7).fill("")]);
  const transcript = new ScrollView({ render: () => lines, invalidate() {} }, { primary: true, follow: "none", scrollbar: "hidden" });
  tui.setLayoutRoot(transcript);
  tui.start();
  try {
    for (const i of [...images.keys(), 0]) {
      output = "";
      transcript.scrollTo(i * 8);
      tui.renderNow();
      assert.ok(output.includes(images[i].sequence), `full payload for image ${i}`);
      assert.ok(tui.getScreenLines()[0].length < 512);
      const uploads = (tui as any).uploadedKittyImages;
      assert.ok(uploads.size <= 17);
      assert.equal(uploads.get(500 + i).transmissionBytes, images[i].sequence.length);
    }
    output = "";
    transcript.scrollTo(1);
    tui.renderNow();
    assert.match(output, /\x1b_Ga=p,/);
    assert.ok(!output.includes("AAAA"));
  } finally {
    tui.stop({ preserveScreen: true });
    setCapabilities(capabilities);
  }
});

test("fullscreen Kitty image rows keep the separator and sidebar text on redraw and resize", () => {
  const capabilities = getCapabilities();
  setCapabilities({ ...capabilities, images: "kitty" });
  let output = "";
  const terminal = {
    columns: 140, rows: 10,
    start() {}, stop() {}, write(data: string) { output += data; }, hideCursor() {}, showCursor() {},
  };
  const tui = new TuiAltScreen(terminal as unknown as Terminal, false);
  let sidebarText = "SIDEBAR ORIGINAL";
  // The large encoded payload exercises contiguous Kitty chunks and the
  // registered image ID exercises placement-only redraws.
  const image = renderImage("A".repeat(8192), { widthPx: 80, heightPx: 72 }, {
    imageId: 12345, maxWidthCells: 8, maxHeightCells: 4, moveCursor: false,
  });
  assert.ok(image);
  assert.ok(image.rows > 1);
  const chat = { render: () => ["chat", `  ${image.sequence}`, ...Array(image.rows + 9).fill("")], invalidate() {} };
  const transcript = new ScrollView(chat, { primary: true, follow: "none", scrollbar: "auto" });
  tui.setLayoutRoot(transcript);
  const compositor = new ResponsiveSidebarCompositor(tui, () => Array(6).fill(sidebarText), () => [],
    (width) => shouldShowSidebar(width, "auto"));
  compositor.install();
  tui.start();
  try {
    output = "";
    tui.renderNow(true);
    const check = (expected: string, visible = true) => {
      const rows = tui.getScreenLines();
      const index = rows.findIndex((row) => row.includes("\x1b_G"));
      assert.equal(index, 1);
      const anchor = rows[index].replace(/\x1b_G[^\x1b]*\x1b\\/g, "");
      const row = stripTerminalSequences(anchor);
      if (visible) {
        assert.equal(row.indexOf(expected), terminal.columns - 42);
        assert.equal(row[terminal.columns - 43], "│");
        const placementAt = output.lastIndexOf(`\x1b[${index + 1};4H\x1b_G`);
        assert.ok(output.indexOf(expected) >= 0 && output.indexOf(expected) < placementAt);
      } else {
        assert.doesNotMatch(row, /SIDEBAR/);
        assert.doesNotMatch(output, /SIDEBAR/);
      }
      assert.match(output, new RegExp(`\\x1b\\[${index + 1};4H\\x1b_G`));
    };
    check(sidebarText);
    assert.ok(output.includes("m=1;"));
    sidebarText = "SIDEBAR UPDATED";
    compositor.paint();
    output = "";
    tui.renderNow(true);
    check(sidebarText);
    assert.ok(output.includes("\x1b_Ga=p,"));
    for (const columns of [100, 160]) {
      terminal.columns = columns;
      output = "";
      tui.renderNow(true);
      check(sidebarText, columns >= 121);
    }
    transcript.scrollTo(1);
    output = "";
    tui.renderNow(true);
    const anchorWithScrollbar = tui.getScreenLines()[0].replace(/\x1b_G[^\x1b]*\x1b\\/g, "");
    const rowWithScrollbar = stripTerminalSequences(anchorWithScrollbar);
    assert.match(rowWithScrollbar.slice(terminal.columns - 44, terminal.columns - 42), /^[│┃█]│$/,
      "the transient chat scrollbar and sidebar divider both paint on the Kitty row");
    assert.match(stripTerminalSequences(output.replace(/\x1b_G[^\x1b]*\x1b\\/g, "")), /[│┃█]│/);
    transcript.scrollTo(2);
    output = "";
    tui.renderNow(true);
    const top = tui.getScreenLines()[0];
    assert.ok(top.includes(`r=${image.rows - 1};`), "partially visible image is cropped at the top");
    assert.ok(top.includes("│"));
    assert.ok(output.includes("\x1b[1;4H\x1b_G"));
  } finally {
    compositor.dispose();
    tui.stop({ preserveScreen: false });
    setCapabilities(capabilities);
  }
});

test("sidebar registers only its local controls", () => {
  const commands: string[] = [];
  const shortcuts: string[] = [];
  const pi = {
    on() {},
    registerCommand(name: string) { commands.push(name); },
    registerShortcut(name: string) { shortcuts.push(name); },
    events: { on() { return () => {}; } },
  };

  sidebar(pi);
  assert.deepEqual(commands, ["sidebar"]);
  assert.deepEqual(shortcuts, ["ctrl+shift+b"]);
});

test("sidebar shortcut leaves web access search free and toggles visibility", async () => {
  const shortcuts = new Map<string, any>([["ctrl+shift+s", { description: "Web search" }]]);
  const modes: string[] = [];
  sidebar({
    on() {},
    registerCommand() {},
    registerShortcut(name: string, options: any) {
      assert.equal(shortcuts.has(name), false, `Shortcut collision: ${name}`);
      shortcuts.set(name, options);
    },
    events: {
      on() { return () => {}; },
      emit(_name: string, event: any) { modes.push(event.mode); },
    },
  });

  assert.equal(shortcuts.get("ctrl+shift+s").description, "Web search");
  const toggle = shortcuts.get("ctrl+shift+b");
  assert.equal(toggle.description, "Toggle sidebar");
  await toggle.handler({});
  await toggle.handler({});
  assert.deepEqual(modes, ["show", "hide"]);
});

test("todo pending call is compact while completed result owns the checklist", () => {
  const tools: any[] = [];
  todo({
    registerTool(tool: any) { tools.push(tool); },
    events: { emit() {} },
  });
  const theme = {
    bold: (text: string) => text,
    fg: (_token: string, text: string) => text,
  };
  const args = { todos: [{ id: "1", content: "Only once", status: "pending" }] };
  const call = tools[0].renderCall(args, theme).render(80).join("\n");
  const result = tools[0].renderResult({ details: args }, {}, theme).render(80).join("\n");

  assert.match(call, /Update todos.*1 items/);
  assert.doesNotMatch(call, /Only once/);
  assert.match(result, /Only once/);
});


test("sidebar defaults, order, folder prefix and hit rows are consistent at every width", () => {
  const state = { title: "Session title", cwd: "/tmp/你好-project", contextTokens: 42, contextPercent: 42, inputTokens: 100, outputTokens: 200, cacheReadTokens: 50, cacheWriteTokens: 0, cost: 0, turns: 1, startedAt: Date.now(), lastTokensPerSecond: 30, performanceStatuses: ["pruned ~10K"], todos: [{ id: "1", content: "Pending work", status: "pending" as const }], modifiedFiles: [{ path: "modified.ts", added: 1, removed: 0 }], mcpServers: [{ name: "docs", connected: true, state: "connected" }], lspServers: ["tsserver"] };
  const layout = renderSidebarLayout(state);
  assert.deepEqual([...layout.headings.values()], ["context", "performance", "mcp", "todo", "lsp", "files"]);
  assert.equal(layout.lines[1], `${FOLDER_ICON} /tmp/你好-project`);
  const rendered = layout.lines.join("\n");
  assert.match(rendered, /▾ Context/); assert.match(rendered, /▸ Performance · pruned ~10K/);
  assert.match(rendered, /▸ MCP · 1\/1 ready/); assert.match(rendered, /▾ Todo · 0\/1/);
  assert.match(rendered, /▸ LSP · 1 attached/); assert.match(rendered, /▸ Modified Files · 1/);
  assert.match(rendered, /Pending work/);
  assert.doesNotMatch(rendered, /modified.ts|tsserver|100 in|200 out|docs/);
  const unverified = renderSidebarLayout({ ...state, mcpServers: [{ name: "docs", connected: false, state: "unknown" }] }, 41, { mcp: true }).lines.join("\n");
  assert.match(unverified, /1 configured · unverified/);
  assert.match(unverified, /Live status unavailable/);
  assert.doesNotMatch(unverified, /0\/1 ready/);
  for (const section of Object.keys(DEFAULT_SECTIONS)) {
    const next = { ...DEFAULT_SECTIONS, [section]: !DEFAULT_SECTIONS[section as keyof typeof DEFAULT_SECTIONS] };
    const opened = renderSidebarLayout(state, 41, next);
    const index = [...opened.headings].find(([, id]) => id === section)![0];
    assert.equal(opened.lines[index].startsWith(next[section as keyof typeof next] ? "▾" : "▸"), true);
  }
  for (const width of [1, 2, 4, 10, 24, 41]) {
    const next = renderSidebarLayout(state, width, { performance: true, mcp: true, files: true, lsp: true });
    assert.ok(next.lines.every((line) => visibleWidth(line) <= width));
  }
});

test("live sidebar refreshes on events, not idle timers, and skips unchanged status snapshots", async (t) => {
  const interval = t.mock.method(globalThis, "setInterval");
  const cwd = mkdtempSync(join(tmpdir(), "pi-sidebar-events-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, "tracked-by-session.txt"), "hello\n");
  writeFileSync(join(cwd, "unrelated.txt"), "keep out\n");
  const handlers = new Map<string, any>();
  const subscriptions = new Map<string, Set<(event: any) => void>>();
  const commands = new Map<string, any>();
  let widget: any;
  const original = { render: () => ["chat"] };
  let paints = 0;
  const tui: any = { mode: "fullscreen", terminal: { columns: 160, rows: 30 }, layoutRoot: original, setLayoutRoot(root: any) { this.layoutRoot = root; }, requestRender() { paints++; } };
  const requests: string[] = [];
  const emit = (name: string, event: any) => { requests.push(name); for (const fn of subscriptions.get(name) ?? []) fn(event); };
  sidebar({
    on(name: string, fn: any) { handlers.set(name, fn); }, registerCommand(name: string, spec: any) { commands.set(name, spec); }, registerShortcut() {},
    getAllTools: () => [{ name: "mcp__fake__tool" }],
    events: { emit, on(name: string, fn: any) { const set = subscriptions.get(name) ?? new Set(); set.add(fn); subscriptions.set(name, set); return () => set.delete(fn); } },
  });
  const theme = { fg: (_role: string, value: string) => value, bold: (value: string) => value };
  const ctx: any = { mode: "tui", hasUI: true, cwd, getContextUsage: () => ({ percent: 42, tokens: 100 }), sessionManager: { getBranch: () => [], getSessionName: () => "Test session" }, ui: { notify() {}, setWidget(_name: string, factory: any) { widget = factory(tui, theme); } } };
  try {
    handlers.get("session_start")({}, ctx);
    assert.deepEqual(requests, [EVENTS.lspStatusRequest, EVENTS.mcpStatusRequest]);
    handlers.get("turn_end")({}, ctx);
    assert.deepEqual(requests, [EVENTS.lspStatusRequest, EVENTS.mcpStatusRequest]);
    const mcp = { version: 1, servers: [{ name: "zero-tool-server", state: "connected", toolCount: 0 }, { name: "failed-server", state: "failed" }] };
    const attached = { version: 1, servers: [{ serverId: "tsserver", root: "/tmp", state: "attached" }] };
    emit(EVENTS.mcpStatus, mcp);
    emit(EVENTS.lspStatus, attached);
    const beforeDuplicate = paints;
    emit(EVENTS.mcpStatus, mcp);
    emit(EVENTS.lspStatus, attached);
    assert.equal(paints, beforeDuplicate);
    emit(EVENTS.performance, { statuses: ["pruned ~10K"] });
    const content = tui.layoutRoot.children[3].children[1].children[0];
    let idRequests = 0;
    ctx.isIdle = () => false;
    ctx.sessionManager.getSessionId = () => { idRequests++; return ""; };
    content.render(9); // “Test session” wraps onto two clickable rows.
    for (const y of [0, 1]) {
      assert.deepEqual(content.handleMouse({ type: "click", button: "left", y }), { handled: true, render: true });
    }
    assert.equal(content.handleMouse({ type: "click", button: "right", y: 0 }), undefined);
    let rows = content.render(41);
    assert.equal(content.handleMouse({ type: "click", button: "left", y: 1 }), undefined); // cwd after resize
    assert.equal(idRequests, 2);
    assert.match(rows.join("\n"), /MCP · 1\/2 ready/);
    assert.match(rows.join("\n"), /LSP · 1 attached/);
    const heading = rows.findIndex((line: string) => line.includes("▸ Performance"));
    assert.deepEqual(content.handleMouse({ type: "click", button: "left", y: heading }), { handled: true, render: true });
    rows = content.render(41);
    assert.match(rows[heading], /▾ Performance/);
    assert.equal(content.handleMouse({ type: "click", button: "left", y: heading + 1 }), undefined);
    assert.equal(content.handleMouse({ type: "click", button: "right", y: heading }), undefined);
    await commands.get("sidebar").handler("mcp", ctx);
    rows = content.render(41);
    assert.match(rows.join("\n"), /zero-tool-server · connected/);
    assert.match(rows.join("\n"), /failed-server · failed/);
    assert.doesNotMatch(rows.join("\n"), /mcp__fake/);
    emit(EVENTS.mcpStatus, { version: 1, servers: [{ name: "zero-tool-server", state: "disconnected", toolCount: 0 }] });
    assert.match(content.render(41).join("\n"), /MCP · 0\/1 ready/);
    emit(EVENTS.mcpStatus, { version: 1, servers: [] });
    rows = content.render(41);
    assert.match(rows.join("\n"), /MCP · No servers configured/);
    assert.equal(content.handleMouse({ type: "click", button: "left", y: rows.findIndex((line: string) => line.includes("MCP")) }), undefined);
    assert.doesNotMatch(rows.join("\n"), /Todo|Modified Files|0\/0/);

    const lsp = (state: string) => emit(EVENTS.lspStatus, { version: 1, servers: [
      { serverId: "tsserver", root: "/tmp", state },
      { serverId: "never-attached", root: "/tmp", state: "failed" },
    ] });
    lsp("detached");
    assert.match(content.render(41).join("\n"), /LSP · 1 disconnected/);
    await commands.get("sidebar").handler("lsp", ctx);
    assert.match(content.render(41).join("\n"), /tsserver · disconnected/);
    assert.doesNotMatch(content.render(41).join("\n"), /never-attached/);
    lsp("attached");
    assert.match(content.render(41).join("\n"), /LSP · 1 attached/);
    assert.doesNotMatch(content.render(41).join("\n"), /LSP.*disconnected/);

    const todo = (status: string) => ({ id: "1", content: "Test task", status });
    emit(EVENTS.todoUpdated, { todos: [todo("in_progress")] });
    assert.match(content.render(41).join("\n"), /▾ Todo · 0\/1/);
    emit(EVENTS.todoUpdated, { todos: [todo("completed")] });
    emit(EVENTS.todoUpdated, { malformed: true });
    assert.match(content.render(41).join("\n"), /▾ Todo · 1\/1/);
    emit(EVENTS.todoUpdated, { todos: [] });
    assert.doesNotMatch(content.render(41).join("\n"), /Todo/);

    const currentRows = () => content.render(41).join("\n");
    async function waitForRows(predicate: () => boolean) {
      for (let i = 0; i < 60 && !predicate(); i++) await new Promise((resolve) => setTimeout(resolve, 25));
      assert.ok(predicate(), currentRows());
    }
    handlers.get("tool_result")({ toolName: "write", isError: false, input: { path: "tracked-by-session.txt" } }, ctx);
    await waitForRows(() => /Modified Files.*1/.test(currentRows()));
    if (!currentRows().includes("tracked-by-session.txt")) await commands.get("sidebar").handler("files", ctx);
    assert.match(currentRows(), /tracked-by-session\.txt/);
    assert.doesNotMatch(currentRows(), /unrelated\.txt/);
    rmSync(join(cwd, "tracked-by-session.txt"));
    handlers.get("tool_result")({ toolName: "bash" }, ctx);
    await waitForRows(() => !currentRows().includes("Modified Files"));
    assert.equal(interval.mock.callCount(), 0);
  } finally { handlers.get("session_shutdown")(); widget?.dispose(); }
  assert.equal(tui.layoutRoot, original);
});
