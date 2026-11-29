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
  changedModifiedPaths,
  parseGitNumstat,
  parseGitStatus,
  pathsFromToolCall,
  refreshModifiedFiles,
  touchedPathsFromBranch,
} from "../lib/sidebar/modified-files.ts";
import todo from "../extensions/todo.ts";
import { visibleWidth } from "@earendil-works/pi-tui";

test("auto visibility follows the OpenCode width threshold", () => {
  assert.equal(shouldShowSidebar(120, "auto"), false);
  assert.equal(shouldShowSidebar(121, "auto"), true);
  assert.equal(shouldShowSidebar(80, "show"), true);
  assert.equal(shouldShowSidebar(200, "hide"), false);
});

test("context pressure escalates only near the context limit", () => {
  assert.equal(contextPressureToken(null), "text");
  assert.equal(contextPressureToken(74), "text");
  assert.equal(contextPressureToken(75), "warning");
  assert.equal(contextPressureToken(89), "warning");
  assert.equal(contextPressureToken(90), "error");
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
  const expanded = renderSidebar(state, 24, true).join("\n");
  assert.match(rendered, /Todo \(4\/10\)/);
  assert.match(rendered, /✓ Todo item 0/);
  assert.match(rendered, /Todo item 9/);
  assert.match(rendered, /\+2 more files/);
  assert.doesNotMatch(rendered, /file-9\.ts/);
  assert.match(expanded, /le-9\.ts/);
  assert.match(expanded, /Show fewer files/);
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

    const files = await new Promise<any[]>((resolveFiles) => refreshModifiedFiles(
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

test("session file attribution restores persisted paths and direct edit calls", () => {
  const cwd = "/tmp/project";
  const branch = [
    { type: "custom", customType: "local-sidebar-files", data: { paths: ["generated.txt"] } },
    {
      type: "message",
      message: {
        role: "assistant",
        content: [
          { type: "toolCall", name: "edit", arguments: { path: "src/app.ts" } },
          { type: "toolCall", name: "read", arguments: { path: "README.md" } },
        ],
      },
    },
  ];
  assert.deepEqual([...touchedPathsFromBranch(branch, cwd)].sort(), ["/tmp/project/src/app.ts", "generated.txt"]);
  assert.deepEqual(pathsFromToolCall("apply_patch", {
    patchText: "*** Begin Patch\n*** Update File: src/a.ts\n*** Add File: src/b.ts\n*** End Patch",
  }, cwd), ["/tmp/project/src/a.ts", "/tmp/project/src/b.ts"]);
});

test("snapshot comparison attributes only files changed by a mutating tool", () => {
  const before = [
    { path: "already-dirty.ts", added: 1, removed: 0 },
    { path: "changed.ts", added: 1, removed: 0 },
  ];
  const after = [
    { path: "already-dirty.ts", added: 1, removed: 0 },
    { path: "changed.ts", added: 2, removed: 1 },
    { path: "generated.ts", added: 3, removed: 0 },
  ];
  assert.deepEqual(changedModifiedPaths(before, after), ["changed.ts", "generated.ts"]);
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
