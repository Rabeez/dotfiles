import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import sidebar from "../extensions/sidebar.ts";
import { FileDiffOverlay } from "../lib/sidebar/diff-overlay.ts";
import { loadFileDiff } from "../lib/sidebar/file-diff.ts";
import { collectModifiedFiles, refreshModifiedFiles } from "../lib/sidebar/modified-files.ts";
import { EVENTS } from "../lib/contracts/events.ts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "pi-sidebar-diff-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
  const write = (path: string, text: string) => writeFileSync(join(root, path), text);
  git("init", "-q");
  git("config", "user.name", "Diff test");
  git("config", "user.email", "diff@example.test");
  return { root, git, write };
}

async function waitFor<T>(read: () => T, accept: (value: T) => boolean) {
  for (let retry = 0; retry < 150; retry++) {
    const value = read();
    if (accept(value)) return value;
    await delay(20);
  }
  assert.fail(`Timed out waiting for the diff: ${read()}`);
}

const plainTheme = { fg: (_role: string, text: string) => text } as Theme;
const file = (path: string) => ({ path, added: null, removed: null });

test("file patch uses the repo root and literal paths, combining staged and unstaged changes", async (t) => {
  const { root, git, write } = fixture(t);
  const signal = new AbortController().signal;
  const literal = ":(glob)[x].txt";
  const subdir = join(root, "nested");
  mkdirSync(subdir);
  write(literal, "before\n");
  write("deleted.txt", "gone soon\n");
  write("rename old.txt", "rename me\n");
  git("add", ".");
  // The empty-tree comparison also works before the first commit.
  assert.match((await loadFileDiff(root, file(literal), signal)).patch, /\+before/);
  git("commit", "-qm", "base");
  write(literal, "staged\n");
  git("--literal-pathspecs", "add", "--", literal);
  write(literal, "worktree\n");
  rmSync(join(root, "deleted.txt"));
  git("mv", "rename old.txt", "renamed.txt");
  write("--new file.txt", "added\n\x1b[2J\n");
  const { patch } = await loadFileDiff(subdir, file(literal), signal);
  assert.match(patch, /-before\n\+worktree/);
  assert.doesNotMatch(patch, /staged|gone soon|renamed/);
  assert.match((await loadFileDiff(root, file("deleted.txt"), signal)).patch, /-gone soon/);
  const added = (await loadFileDiff(root, file("--new file.txt"), signal)).patch;
  assert.match(added, /\+added/);
  assert.ok(!added.includes("\x1b"));
  const renamed = (await collectModifiedFiles(root, null)).find((row) => row.path === "renamed.txt")!;
  assert.match((await loadFileDiff(root, renamed, signal)).patch, /rename from rename old\.txt\nrename to renamed\.txt/);
});

test("wrapped file rows open one centered overlay and shutdown closes it", async (t) => {
  const { root, write } = fixture(t);
  const path = "a-file-name-long-enough-to-wrap-in-the-sidebar.txt";
  const outside = "outside.txt";
  write(path, "new\n");
  const branch = [
    { type: "custom", customType: "local-sidebar-files", data: { paths: [outside] } },
    { type: "message", message: {
      role: "toolResult", toolName: "write", isError: false, details: { filePath: path },
    } },
  ];
  const handlers = new Map<string, Function>();
  const events = new Map<string, Function>();
  const original = { render: () => ["chat"] };
  const tui = { mode: "fullscreen", terminal: { columns: 160, rows: 30 }, layoutRoot: original, setLayoutRoot(layout: typeof original) { this.layoutRoot = layout; }, requestRender() {} };
  sidebar({ on(name: string, handler: Function) { handlers.set(name, handler); }, registerCommand() {}, registerShortcut() {},
    events: { on(name: string, handler: Function) { events.set(name, handler); } } });
  let widget: { dispose(): void } | undefined;
  let opens = 0;
  let closes = 0;
  const ctx = {
    mode: "tui", cwd: root,
    sessionManager: { getBranch: () => branch },
    ui: {
      setWidget(_name: string, factory: Function) { widget = factory(tui, plainTheme); },
      custom(factory: Function, options: { overlay: boolean; overlayOptions: { anchor: string } }) {
        opens++;
        assert.equal(options.overlay, true);
        assert.equal(options.overlayOptions.anchor, "center");
        return new Promise<void>((resolve) => {
          const overlay: FileDiffOverlay = factory(tui, plainTheme, undefined, () => { closes++; overlay.dispose(); resolve(); });
          assert.match(overlay.render(120)[0], /Diff · a-file-name-long-enough-to-wrap-in-the-sidebar\.txt/);
        });
      },
    },
  };
  try {
    handlers.get("session_start")!({}, ctx);
    // An external write during a shell command must not be claimed by this session.
    await handlers.get("tool_call")?.({ toolName: "bash", toolCallId: "shell", input: { command: "git status" } }, ctx);
    write(outside, "external edit\n");
    await handlers.get("tool_result")!({ toolName: "bash", toolCallId: "shell", isError: false }, ctx);
    await handlers.get("turn_end")!({}, ctx);
    const content = (tui.layoutRoot as any).children[3].children[1].children[0];
    const render = () => content.render(41) as string[];
    const collapsed = await waitFor(render, (rows) => rows.some((row) => row.includes("▸ Modified Files")));
    const y = collapsed.findIndex((row) => row.includes("▸ Modified Files"));
    const click = (row: number) => content.handleMouse({ type: "click", button: "left", y: row });
    click(y);
    for (const content of ["Finish the first task", "Start the next task"]) {
      const details = { todos: [{ id: content, content, status: "in_progress" }] };
      events.get(EVENTS.todoUpdated)!(details);
      await handlers.get("tool_result")!({ toolName: "todo", isError: false, details }, ctx);
      await handlers.get("turn_end")!({}, ctx);
      await waitFor(render, (rows) => rows.some((row) => row.includes(content)));
      assert.match(render().join("\n"), /▾ Modified Files/);
    }
    events.get(EVENTS.todoUpdated)!({ todos: [] });
    const expanded = render();
    assert.ok(expanded.length >= y + 3);
    assert.doesNotMatch(expanded.join("\n"), /outside\.txt/);
    assert.match(expanded[y + 1], /a-file-name/);
    assert.match(expanded[y + 2], /idebar\.txt/);
    assert.deepEqual(click(y + 2), { handled: true, render: true });
    click(y + 1);
    assert.equal(opens, 1);
  } finally {
    handlers.get("session_shutdown")!();
    widget?.dispose();
  }
  assert.equal(closes, 1);
});

test("Modified Files popup wraps the full path and diff without clipping after resize", async (t) => {
  const { root, write } = fixture(t);
  const path = `nested/${"long-component-".repeat(4)}path-tail.txt`;
  mkdirSync(join(root, "nested"));
  const body = `${"new-content-".repeat(15)}change-tail`;
  write(path, `${body}\n`);
  const tui = { terminal: { rows: 18 }, requestRender() {} } as unknown as TUI;
  let closed = false;
  const overlay = new FileDiffOverlay(root, file(path), tui, plainTheme, () => { closed = true; });
  t.after(() => overlay.dispose());
  const read = (width: number) => {
    const rows = overlay.render(width);
    assert.ok(rows.every(row => visibleWidth(row) === width));
    return rows.map(stripTerminalSequences);
  };
  for (const width of [40, 19, 120]) {
    let rows = await waitFor(() => read(width), rows => rows.some(row => /Unified|Side by side/i.test(row)) || rows.some(row => row.includes("new-content")));
    if (width === 120) assert.match(rows[0], /path-tail\.txt.*×/);
    else {
      const count = Math.ceil(path.length / (width - 4));
      assert.equal(rows.slice(1, 1 + count).map(row => row.slice(1, -1).trim()).join(""), path);
      assert.match(rows[0], /Diff.*×/);
    }
    overlay.handleInput("\x1b[F"); // End
    rows = read(width);
    assert.match(rows.map(row => row.slice(1, -1).trim()).join(""), /change-tail/);
    overlay.handleInput("\x1b[H"); // Home
  }
  overlay.handleMouse({ type: "click", button: "left", x: 117, y: 0 } as TuiMouseEvent);
  assert.ok(closed);
});

test("an unavailable Git scan is distinct from an empty worktree", async (t) => {
  const { root } = fixture(t);
  const scan = (cwd: string) => new Promise((resolve) => refreshModifiedFiles(cwd, new Set(["gone.txt"]), resolve));
  assert.equal(await scan(join(root, "missing")), null);
  assert.deepEqual(await scan(root), []);
});

test("Delta overlay scrolls and reflows from two columns to one without losing long lines", async (t) => {
  if (spawnSync("delta", ["--version"]).error) return t.skip("Delta is not installed");
  const { root, git, write } = fixture(t);
  const path = "example.txt";
  write(path, Array.from({ length: 30 }, (_, i) => `This is a line of text, before-${i}\n`).join(""));
  git("add", ".");
  git("commit", "-qm", "base");
  write(path, Array.from({ length: 30 }, (_, i) => `This is a line of text, after-${i}\n`).join("") + `${"x".repeat(240)}TAIL\n`);
  const tui = { terminal: { rows: 18 }, requestRender() {} } as unknown as TUI;
  let closes = 0;
  const overlay = new FileDiffOverlay(root, file(path), tui, plainTheme, () => { closes++; overlay.dispose(); });
  t.after(() => overlay.dispose());
  const read = (width: number) => {
    const lines = overlay.render(width);
    assert.equal(lines.length, 16);
    assert.ok(lines.every((line) => visibleWidth(line) === width));
    return stripTerminalSequences(lines.join("\n"));
  };
  const wide = await waitFor(() => read(142), (text) => text.includes("Side by side"));
  assert.match(wide, /before-0.*after-0/);
  assert.equal(overlay.handleMouse({ type: "wheel", wheelDelta: 4 } as TuiMouseEvent)?.handled, true);
  assert.notEqual(read(142), wide);
  overlay.handleInput("\x1b[F"); // End
  assert.match(read(142), /after-29/);
  assert.match(read(142), /TAIL/);
  assert.doesNotMatch(read(55), /Side by side/);
  await waitFor(() => read(55), (text) => text.includes("Unified ·"));
  overlay.handleInput("\x1b[F");
  assert.match(read(55), /TAIL/);
  overlay.handleInput("\x1b[H"); // Home
  assert.doesNotMatch(read(55), /before-0.*after-0/);
  assert.match(read(55), /before-0/);
  assert.doesNotMatch(read(55), /\[0K/);
  overlay.handleInput("\x1b");
  assert.equal(closes, 1);
});
