import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters as plain } from "node:util";
import { getMarkdownTheme, getPackageDir } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { SUBAGENT_ROLES } from "../lib/subagents/roles.ts";

const { loadThemeFromPath, setThemeInstance } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/theme/theme.js")).href);

// Installed Pi resolves extension peer imports through its loader. Node tests
// need the same peers explicitly, without mutating the installed node_modules.
const installed = process.env.PI_FLEET_PACKAGE ?? join(homedir(), ".pi/agent/npm/node_modules/pi-subagents");
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith("@earendil-works/") && context.parentURL?.includes("/pi-subagents/")) {
    return next(specifier, { ...context, parentURL: import.meta.url });
  }
  return next(specifier, context);
} });
test("Pi package discovery loads the patched source entry, not the unpatched bundle", () => {
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.deepEqual(manifest.pi.extensions, ["./index.js"]);
});

const importPackage = (name: string) => import(pathToFileURL(join(installed, "src", name)).href);
const { SubagentFleetComponent, collectFleetSnapshot } = await importPackage("tui/fleet.js");
const { fleetAgentIdentityColor } = await importPackage("tui/fleet-status.js");
const { assignmentFor, chatAgentRows, createChatFleetPresenter, createFleetTimeline, countsText } = await importPackage("tui/fleet-workbench.js");
const { registerLivePromptAudit } = await importPackage("runs/foreground/prompt-audit.js");
const { renderFleetTranscript } = await importPackage("tui/fleet-transcript.js");
const { formatAsyncRunTranscript } = await importPackage("runs/background/fleet-view.js");
const { readFleetTranscript } = await importPackage("shared/fleet-transcript-reader.js");
const { getArtifactPaths, getArtifactsDir } = await importPackage("shared/artifacts.js");
hooks.deregister();

for (const scheme of ["latte", "mocha"]) test(`Fleet renders and navigates in ${scheme} at wide and narrow widths`, () => {
  const cwd = mkdtempSync(join(tmpdir(), "pi-fleet-test-"));
  const theme = loadThemeFromPath(new URL(`../themes/catppuccin-neutral-${scheme}.json`, import.meta.url).pathname, "truecolor");
  setThemeInstance(theme);
  for (const role of SUBAGENT_ROLES) assert.equal(fleetAgentIdentityColor(role.id), role.colorToken);
  assert.equal(new Set(SUBAGENT_ROLES.map(role => theme.fg(role.colorToken, "role"))).size, SUBAGENT_ROLES.length);
  const root = getArtifactsDir(undefined, cwd);
  const transcript = getArtifactPaths(root, "run-a", "worker", 0).transcriptPath;
  const state = {
    currentSessionId: "session", baseCwd: cwd, asyncJobs: new Map(),
    foregroundRuns: new Map(), fleetReviewed: new Set(),
    foregroundControls: new Map([["run-a", { runId: "run-a", sessionId: "session", startedAt: 1, cwd,
      activeChildren: new Map([[0, { index: 0, agent: "worker", description: "Fix duplicated diagnostics in the Neovim workbench" }],
        [1, { index: 1, agent: "reviewer", description: "Review keymaps" }]]) }]]),
  };
  const tui = { terminal: { rows: 32 }, requestRender() {} };
  let closed = false;
  const ui = new SubagentFleetComponent(tui, theme, state, () => { closed = true; }, { markdownTheme: getMarkdownTheme() });
  function draw(width: number) {
    const lines: string[] = ui.render(width);
    assert(lines.every(line => visibleWidth(line) <= width));
    return { ansi: lines.join("\n"), text: lines.map(plain).join("\n") };
  }
  try {
    mkdirSync(root, { recursive: true });
    writeFileSync(transcript, [
      { recordType: "message", role: "user", text: "INJECTED SECRET PROMPT" },
      { recordType: "message", role: "assistant", text: "**Patch**\n\n```ts\nconst color = 42;\n```" },
      { recordType: "tool_start", toolCallId: "one", toolName: "bash", argsPreview: "npm test" },
      { recordType: "message", role: "toolResult", toolCallId: "one", toolName: "bash", text: "PRIVATE TOOL OUTPUT" },
      { recordType: "message", role: "user", text: "Please check the **reload** case." },
      ...Array.from({ length: 34 }, (_, i) => ({ recordType: "message", role: "assistant", text: `Activity ${i}` })),
    ].map(line => JSON.stringify(line)).join("\n") + "\n");
    const assignment = "Audit the diagnostic overlap before changing Neovim’s workbench renderer";
    registerLivePromptAudit(state.foregroundControls.get("run-a"), 0, assignment, `PRIVATE RUNTIME ADDITIONS\n${assignment}`);
    const wide = draw(114).text;
    assert.match(wide, /worker.*Fix duplicated/);
    assert.match(wide, /reviewer.*Review keymaps/);
    assert.match(wide, /▸.*worker · running · Foreground/);
    assert.doesNotMatch(wide, /Task: Audit the diagnostic overlap|Run run-a|PRIVATE RUNTIME ADDITIONS/);
    assert.match(draw(45).text, /worker/);
    assert.doesNotMatch(draw(45).text, /Activity/);
    ui.handleInput("\r");
    const narrow = draw(45).text;
    assert.match(narrow, /Activity 33/);
    ui.handleMouse({ type: "click", button: "left", x: 2, y: 3, width: 45 });
    const expanded = draw(45).text;
    assert.match(expanded, /▾.*worker/);
    assert.match(expanded, /Task: Audit the diagnostic overlap[^\n]*\n[^\n]*changing Neovim/);
    assert.match(expanded, /Run run-a · child 1/);
    ui.handleInput("\x1b[H");
    const top = draw(114);
    assert.match(top.text, /const color = 42/);
    assert.match(top.text, /Parent \/ operator/);
    assert.match(top.ansi, /\x1b\[[^m]+m(?:const|42)/);
    assert.doesNotMatch(top.text, /INJECTED SECRET|PRIVATE TOOL OUTPUT/);
    appendFileSync(transcript, JSON.stringify({ recordType: "message", role: "assistant", text: "Fresh output" }) + "\n");
    const paused = draw(114).text;
    assert.match(paused, /New output ↓/);
    assert.doesNotMatch(paused, /Fresh output/);
    ui.handleInput("\x1b[F");
    assert.match(draw(114).text, /Fresh output/);
    ui.handleInput("\x1b[H");
    ui.handleInput("x");
    assert.match(draw(114).text, /PRIVATE TOOL OUTPUT/);
    ui.handleInput("\x1b");
    ui.handleInput("j");
    assert.match(draw(114).text, /Task: Review keymaps[\s\S]*No activity recorded yet/);
    ui.handleInput("k");
    assert.match(draw(114).text, /const color = 42/);
    ui.handleInput("2");
    assert.match(draw(114).text, /No final response recorded yet/);
    ui.handleInput("\x1b");
    ui.handleInput("\x1b");
    assert(closed);
  } finally {
    ui.dispose();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("external output preview preserves Markdown and excludes report fields", () => {
  const directory = mkdtempSync(join(tmpdir(), "pi-fleet-output-"));
  try {
    const text = "## Produced output\n\n- **Finished** compilation\n";
    writeFileSync(join(directory, "output-0.log"), text);
    const status = { runId: "test-run", state: "complete", mode: "single", steps: [{ index: 0, agent: "compiler", status: "complete" }] };
    const report = formatAsyncRunTranscript(status, directory, { index: 0 });
    assert.match(report, /Run: test-run[\s\S]*Transcript tail/);
    const preview = formatAsyncRunTranscript(status, directory, { index: 0, contentOnly: true });
    assert.equal(preview.trimEnd(), text.trimEnd());
    assert.doesNotMatch(preview, /test-run|output-0\.log|Transcript tail/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("expanded Fleet procedures map the labeled bottom edge to the same tool", () => {
  const theme = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
  setThemeInstance(theme);
  const toolRows = new Map();
  const lines = renderFleetTranscript({ events: [{ kind: "tool", toolCallId: "cli", status: "done", name: "bash",
    argsPayload: JSON.stringify({ command: "printf 'hi'" }), output: "hi", startedAt: 0, endedAt: 1500 }] },
  40, theme, getMarkdownTheme(), { expandedTools: true, toolRows });
  const bottom = lines.findIndex((line: string) => plain(line).includes("Collapse"));
  assert.equal(toolRows.get(0), "cli");
  assert.equal(toolRows.get(bottom), "cli");
  assert.match(plain(lines[bottom]), /╰─ Collapse .*╯/);
  assert.doesNotMatch(lines.map(plain).join("\n"), /Took 1.5s/);
});

test("chat roster projects live activity and opens the same retained Fleet identity", () => {
  const item = { kind: "foreground-active", key: "foreground-active:run-a:2", runId: "run-a", agent: "worker", index: 2,
    state: "running", updatedAt: 2000, activeChild: { currentTool: "read", currentPath: "/repo/file.ts" } };
  assert.deepEqual(chatAgentRows([item], new Set(), 5000), [{ id: "foreground:run-a:2", phase: "running", label: "worker", task: "", status: "read file.ts" }]);
  assert.equal(chatAgentRows([{ ...item, question: { message: "Which branch?" } }])[0].status, "Needs input: Which branch?");
  const completed = { ...item, kind: "foreground-recent", state: "complete" };
  assert.equal(chatAgentRows([completed], new Set(), 30_000).length, 0);
  assert.equal(chatAgentRows([completed], new Set(), 4000)[0].id, "foreground:run-a:2");
  assert.equal(chatAgentRows([{ ...completed, state: "failed" }], new Set(["foreground:run-a:2"])).length, 0);
});

test("watcher snapshots follow owned subscriptions and actual poll progress", () => {
  const handlers = new Map<string, Function>();
  let snapshot: any;
  const pi = { on(name: string, run: Function) { handlers.set(name, run); }, events: { emit(name: string, payload: any) {
    assert.equal(name, "local-live-work/snapshot/v1");
    snapshot = payload;
    payload.handled = true;
  } } };
  const state = { currentSessionId: "path", waitSubscriptions: new Map([
    ["owned", { sessionId: "path", token: "owned", requestedId: "worker", runId: "run-1", targetKind: "async", createdAt: 1000, expiresAt: 6000 }],
    ["foreign", { sessionId: "other", token: "foreign", requestedId: "other", runId: "run-2", targetKind: "async", createdAt: 1000, expiresAt: 6000 }],
  ]) };
  const ctx = { mode: "tui", sessionManager: { getSessionId: () => "id" } };
  const present = createChatFleetPresenter(pi, state, () => {}, { enabled: true, defaultTimeoutMs: 12_000 });
  const run = (name: string, event: object) => handlers.get(name)?.(event, ctx);
  run("tool_execution_start", { toolName: "bg_wait", toolCallId: "1", args: { all: true, timeoutMs: 30_000 } });
  run("tool_execution_start", { toolName: "bg_wait", toolCallId: "2", args: { id: "run-1", nonBlocking: true } });
  run("tool_execution_update", { toolCallId: "1", partialResult: { content: [{ type: "text", text: "2 jobs running\nChecking again" }] } });
  assert.equal(present(ctx), true);
  assert.equal(snapshot.sessionId, "id");
  assert.deepEqual(snapshot.watchers.map((row: any) => row.id), ["watch:owned", "poll:1"]);
  const [watch, poll] = snapshot.watchers;
  assert.equal(watch.deadlineAt, 6000);
  assert.equal(poll.deadlineAt - poll.startedAt, 30_000);
  assert.deepEqual(poll.preview, ["2 jobs running", "Checking again"]);
  run("tool_execution_end", { toolCallId: "1" });
  present(ctx);
  assert.deepEqual(snapshot.watchers.map((row: any) => row.id), ["watch:owned"]);
});

test("Fleet prefers async child task descriptions and uses retained foreground session names", () => {
  assert.equal(assignmentFor({ kind: "async", run: { mode: "single" }, step: { agent: "reviewer", label: "QA", description: "Verify keyboard focus" } }), "Verify keyboard focus");
  assert.equal(assignmentFor({ kind: "foreground-recent", agent: "worker", child: { sessionName: "worker: Update lookup" } }), "Update lookup");
  assert.equal(assignmentFor({ kind: "async", run: { mode: "single" }, description: "Generic agent profile" }), "");
});

test("lifecycle notices are display-only, deduplicated, and jump to the same child after completion", async () => {
  const entries: any[] = [];
  let paint: any;
  let opened: string | undefined;
  const observe = createFleetTimeline({ registerEntryRenderer(_name: string, render: unknown) { paint = render; },
    appendEntry(customType: string, data: unknown) { entries.push({ type: "custom", customType, data }); } },
  (key: string) => { opened = key; });
  const ctx = { sessionManager: { getSessionId: () => "session", getBranch: () => entries } };
  const state = { currentSessionId: "session", asyncJobs: new Map(), foregroundControls: new Map(), foregroundRuns: new Map(), fleetReviewed: new Set(), fleetQuestions: () => [] as any[] };
  observe(ctx, [], state);
  state.foregroundControls.set("run-a", { runId: "run-a", sessionId: "session", currentAgent: "worker" });
  const update = () => observe(ctx, collectFleetSnapshot(state).items, state);
  update(); update();
  state.fleetQuestions = () => [{ runId: "run-a", childIndex: 0, message: "Which branch?", expectsReply: true }];
  update();
  state.fleetQuestions = () => [];
  update();
  state.foregroundControls.clear();
  state.foregroundRuns.set("run-a", { runId: "run-a", sessionId: "session", children: [{ agent: "worker", index: 0, status: "failed", error: "Exit 1" }] });
  update(); update();
  assert.deepEqual(entries.map(entry => entry.data.phase), ["running", "waiting", "running", "failed"]);
  assert.equal(new Set(entries.map(entry => entry.data.key)).size, 1);
  const theme = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
  const items = collectFleetSnapshot(state).items;
  assert.match(plain(countsText(items, theme)), /1 failed/);
  const component = paint(entries.at(-1), {}, theme);
  assert.match(plain(component.render(80).join(" ")), /Failed worker.*Exit 1/);
  component.handleMouse({ type: "click", button: "left" });
  assert.equal(opened, "foreground:run-a:0");
});

test("native Pi JSONL fallback renders Markdown and ordered tool cards without exposing the initial prompt", () => {
  const cwd = mkdtempSync(join(tmpdir(), "pi-fleet-native-"));
  try {
    const file = join(cwd, "chat.jsonl");
    const records = [
      { role: "user", content: "private initial prompt" },
      { role: "assistant", content: [{ type: "text", text: "**Before**" }, { type: "toolCall", id: "one", name: "bash", arguments: { command: "ls" } }, { type: "text", text: "After" }] },
      { role: "toolResult", toolCallId: "one", toolName: "bash", content: [{ type: "text", text: "file.txt" }] },
    ];
    writeFileSync(file, records.map(message => JSON.stringify({ type: "message", message })).join("\n") + "\n");
    const transcript = readFleetTranscript(file, { trustedRoots: [cwd] });
    assert.deepEqual(transcript.events.map((event: any) => event.kind), ["assistant", "tool", "assistant"]);
    const theme = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
    const text = plain(renderFleetTranscript(transcript, 45, theme, getMarkdownTheme(), { expandedTools: true }).join("\n"));
    assert.match(text, /Before[\s\S]*\$ ls[\s\S]*file\.txt[\s\S]*After/);
    assert.doesNotMatch(text, /private initial prompt/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
