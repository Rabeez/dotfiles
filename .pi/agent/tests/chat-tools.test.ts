import assert from "node:assert/strict";
import test, { before } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPackageDir, SkillInvocationMessageComponent } from "@earendil-works/pi-coding-agent";
import { installTranscriptCache } from "../lib/sidebar/transcript-cache.ts";
import { Container, ScrollView, VStack, Text, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { decorateCodemodeRenderer, decorateToolResultRenderer, createCompactToolRenderers, summarizeToolResult } from "../lib/visual-polish/tools.ts";
import { shellCommandLines, toolArguments } from "../lib/visual-polish/tool-content.ts";
import { createDiagnosticNoticeRenderer, diagnosticHeading, diagnosticSummary, diagnosticText } from "../lib/visual-polish/diagnostics.ts";

import { installSkillCards } from "../lib/visual-polish/transcript.ts";
import { renderTodoList } from "../lib/todo/rendering.ts";

const { initTheme, loadThemeFromPath, setThemeInstance } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/theme/theme.js")).href);
const { ToolExecutionComponent } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/components/tool-execution.js")).href);
const { CustomMessageComponent } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/components/custom-message.js")).href);
const theme = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
before(() => { initTheme(undefined, false); setThemeInstance(theme); });
const result = (text: string) => ({ content: [{ type: "text", text }] });
const plain = (component: any, width = 100) => component.render(width).map(stripTerminalSequences);
const context = (args: any = {}) => ({ args, isPartial: false, isError: false, state: {}, outputPad: 1 });
const mouse = (y: number, extra: any = {}) => ({ type: "click", button: "left", x: 5, y, screenX: 5, screenY: y, width: 100, height: 40, ...extra });

test("completed transcript rows reuse output until content, disclosure, width or theme changes", async () => {
  const components = join(getPackageDir(), "dist/modes/interactive/components");
  const { UserMessageComponent } = await import(pathToFileURL(join(components, "user-message.js")).href);
  const { AssistantMessageComponent } = await import(pathToFileURL(join(components, "assistant-message.js")).href);
  const doc = new Container(), chat = new Container();
  for (const section of [new Container(), new Container(), chat]) doc.addChild(section);
  const root = new VStack([new ScrollView(doc, { primary: true })]);
  const user = new UserMessageComponent("question");
  const assistant = new AssistantMessageComponent(result("answer"));
  const tool = new ToolExecutionComponent("bash", "id", { command: "echo hello" },
    { showImages: false }, createCompactToolRenderers("bash"), { requestRender() {} }, "/tmp");
  const rows = [user, assistant, tool];
  const counts = [0, 0, 0];
  const originals = rows.map((row, i) => {
    const render = row.render.bind(row);
    row.render = (width: number) => { counts[i]++; return render(width); };
    return row.render;
  });
  const dispose = installTranscriptCache(root);
  assert.ok(dispose);
  for (const row of rows) chat.addChild(row);
  assistant.updateContent(result("streaming"), true);
  plain(chat); plain(chat);
  assert.deepEqual(counts, [1, 2, 2]);
  assistant.updateContent(result("complete"), false);
  tool.updateResult(result("secret detail"));
  for (let i = 0; i < 10; i++) assert.match(plain(chat).join("\n"), /complete/);
  assert.deepEqual(counts, [1, 3, 3]);
  const title = plain(chat).findIndex((line: string) => line.includes("Bash"));
  assert.ok(title > 0);
  chat.handleMouse(mouse(title) as any);
  assert.match(plain(chat).join("\n"), /secret detail/);
  tool.setExpanded(false);
  assert.doesNotMatch(plain(chat).join("\n"), /secret detail/);
  user.setOutputPad(3);
  plain(chat); plain(chat, 60);
  chat.invalidate(); plain(chat, 60);
  assert.deepEqual(counts, [4, 5, 7]);
  dispose();
  rows.forEach((row, i) => assert.equal(row.render, originals[i]));
});

test("completed tools show one summary, not an excerpt or a second call heading", () => {
  const renderer = createCompactToolRenderers("read");
  const ctx = context({ path: "src/config.ts", offset: 10 });
  assert.deepEqual(renderer.renderCall(ctx.args, theme, ctx).render(100), []);
  const rows = plain(renderer.renderResult(result("a\nb\nc"), { expanded: false }, theme, ctx));
  assert.equal(rows.length, 1);
  assert.match(rows[0], /▸.*Read.*src\/config.ts:10.*3 lines/);
  assert.doesNotMatch(rows[0], /Click|hidden|✓/);
});

test("the compact row never invokes a downstream detail renderer", () => {
  let calls = 0;
  const renderer = decorateToolResultRenderer({ renderResult() { calls++; return new Text("ALL DETAILS", 0, 0); } }, "collapse", "plugin");
  const ctx = context();
  const compact = renderer.renderResult(result("brief"), { expanded: false }, theme, ctx);
  assert.equal(plain(compact).length, 1);
  assert.equal(calls, 0);
  const expanded = renderer.renderResult(result("brief"), { expanded: true }, theme, { ...ctx, lastComponent: compact });
  assert.equal(expanded, compact);
  assert.equal(calls, 1);
  assert.match(plain(expanded).join("\n"), /ALL DETAILS/);
  assert.match(plain(expanded)[0], /╭.*▾/);
  assert.match(plain(expanded).at(-1)!, /╰─+ Collapse ▴ ─╯/);
});

test("expanded output retains every available line instead of another preview", () => {
  const renderer = createCompactToolRenderers("read");
  const output = result(Array.from({ length: 120 }, (_, i) => `source ${i}`).join("\n"));
  const rows = plain(renderer.renderResult(output, { expanded: true }, theme, context({ path: "a", offset: 200 })));
  assert.match(rows.join("\n"), /200 │ source 0/);
  assert.match(rows.join("\n"), /319 │ source 119/);
  assert.doesNotMatch(rows.join("\n"), /hidden|more lines,.*expand/);
});

test("pending command has one row; partial results don't add a second one", () => {
  const renderer = createCompactToolRenderers("bash");
  const ctx = { ...context({ command: "npm test\necho more" }), isPartial: true };
  assert.equal(plain(renderer.renderCall(ctx.args, theme, ctx)).length, 1);
  assert.deepEqual(renderer.renderResult(result("streaming"), { isPartial: true }, theme, ctx).render(80), []);
});

test("every running tool exposes full inputs before output and keeps its disclosure through completion", () => {
  for (const [name, args, tail] of [
    ["web_search", { queries: ["site:macmillan.com Murderbot diaries Platform Decay 2", "second query"], numResults: 8 }, "second query"],
    ["read", { path: "src/main.ts", offset: 173 }, "173"],
    ["mcp__test__lookup", { nested: { filter: "full filter" } }, "full filter"],
    ["codemode", { code: "const value = 42;" }, "42"],
    ["custom_plugin", { options: ["first", "last option"] }, "last option"],
  ] as const) {
    const renderer = name === "codemode" ? decorateCodemodeRenderer({}) : createCompactToolRenderers(name);
    const tool = new ToolExecutionComponent(name, name, {}, { showImages: false }, renderer, { requestRender() {} }, "/tmp");
    assert.equal(plain(tool).length, 2);
    tool.handleMouse(mouse(1));
    tool.updateArgs(args);
    assert.ok(plain(tool, 46).join("\n").includes(tail), name);
    tool.setArgsComplete();
    tool.markExecutionStarted();
    assert.ok(plain(tool).join("\n").includes(tail), name);
    tool.updateResult(result("progress one"), true);
    assert.match(plain(tool).join("\n"), /progress one/);
    tool.handleMouse(mouse(1));
    tool.updateResult(result("progress two"), true);
    assert.equal(plain(tool).length, 2);
    tool.handleMouse(mouse(1));
    assert.match(plain(tool).join("\n"), /progress two/);
    tool.updateResult(result("finished"), false);
    assert.match(plain(tool).join("\n"), /finished/);
    tool.handleMouse(mouse(1));
    assert.equal(plain(tool).length, 2);
  }
});

test("Bash opens before output, follows streaming updates and stays open on completion", () => {
  const tool = new ToolExecutionComponent("bash", "live", { command: "echo start\necho more" },
    { showImages: false }, createCompactToolRenderers("bash"), { requestRender() {} }, "/tmp");
  assert.equal(plain(tool).length, 2); // spacer and one heading
  tool.handleMouse(mouse(1));
  assert.match(plain(tool).join("\n"), /echo more/);
  tool.updateArgs({ command: "echo start\necho more now" });
  tool.setArgsComplete();
  tool.markExecutionStarted();
  assert.match(plain(tool).join("\n"), /echo more now/);
  tool.updateResult(result("first chunk"), true);
  assert.match(plain(tool).join("\n"), /first chunk/);
  tool.handleMouse(mouse(plain(tool).length - 1));
  tool.updateResult(result("second chunk"), true);
  assert.equal(plain(tool).length, 2);
  tool.handleMouse(mouse(1));
  assert.match(plain(tool).join("\n"), /second chunk/);
  tool.updateResult(result("final output"), false);
  assert.match(plain(tool).join("\n"), /final output/);
  tool.handleMouse(mouse(1));
  assert.equal(plain(tool).length, 2);
  tool.handleMouse(mouse(1));
  assert.match(plain(tool).join("\n"), /final output/);
});

test("subagent tool expansion shows each pending and completed assignment without adding a second row", () => {
  const renderer = decorateToolResultRenderer({ renderCall: () => new Text("subagent", 0, 0),
    renderResult: () => new Text("Native result", 0, 0) }, "collapse", "subagent");
  const args = { task: "Original request", chain: [
    { parallel: [{ agent: "scout", task: "Inventory entry points" }, { agent: "reviewer", task: "Check resize behavior" }] },
    { agent: "delegate", as: "verify" },
  ] };
  const tool = new ToolExecutionComponent("subagent", "delegation", args, { showImages: false }, renderer, { requestRender() {} }, "/tmp");
  tool.setArgsComplete();
  tool.markExecutionStarted();
  assert.doesNotMatch(plain(tool).join("\n"), /Assignments|Inventory/);
  tool.setExpanded(true);
  assert.match(plain(tool).join("\n"), /scout · 1: Inventory entry points/);
  assert.match(plain(tool).join("\n"), /delegate · 3 · verify: Original request/);
  tool.updateResult(result("running"), true);
  assert.equal(plain(tool).filter((line: string) => line.includes("Assignments")).length, 1);
  tool.updateResult(result("done"), false);
  assert.match(plain(tool).join("\n"), /reviewer · 2: Check resize behavior[\s\S]*Native result/);
});

test("detached parallel receipt shows the actual child tasks before any results exist", () => {
  const renderer = createCompactToolRenderers("subagent");
  const args = { workflow: "parallel", args: { tasks: [
    { agent: "delegate", label: "Invent a cloud name", task: "Invent a name for a cloud shaped like a teapot." },
    { agent: "delegate", label: "Write a lighthouse haiku", task: "Write a three-line haiku about a lighthouse on a foggy morning." },
  ] }, async: true };
  const tool = new ToolExecutionComponent("subagent", "async-parallel", args, { showImages: false }, renderer, { requestRender() {} }, "/tmp");
  tool.setArgsComplete();
  tool.markExecutionStarted();
  tool.updateResult({ ...result("Detached. Return control now."), details: { mode: "workflow", results: [], workflowChildren: { children: [] } } }, false);
  assert.doesNotMatch(plain(tool).join("\n"), /shaped like a teapot/);
  tool.setExpanded(true);
  const text = plain(tool, 120).join("\n");
  assert.match(text, /Invent a name for a cloud shaped like a teapot\./);
  assert.match(text, /Write a three-line haiku about a lighthouse on a foggy morning\./);
  assert.equal(plain(tool).filter((line: string) => line.includes("Assignments")).length, 1);
});

test("scripted workflow expansion upgrades its plan with actual child assignments as they arrive", () => {
  const renderer = createCompactToolRenderers("subagent");
  const args = { workflow: true, options: { preflight: { lanes: [{ key: "scan", decision: "Find stale paths" }] } } };
  const ctx = { ...context(args), isPartial: true, argsComplete: true, expanded: true };
  const card = renderer.renderCall(args, theme, ctx);
  assert.match(plain(card).join("\n"), /Planned lane · scan: Find stale paths/);
  const output = { ...result("running"), details: { mode: "workflow", results: [
    { agent: "scout", workflowKey: "scan", task: "Inspect the entry points" },
    { agent: "reviewer", workflowKey: "test", task: "[prompt redacted]" },
  ] } };
  assert.deepEqual(plain(renderer.renderResult(output, { isPartial: true }, theme, ctx)), []);
  const rows = plain(card, 40).join("\n");
  assert.match(rows, /scout · scan: Inspect the entry/);
  assert.match(rows, /points/);
  assert.doesNotMatch(rows, /Planned lane|prompt redacted/);
});

test("subagent management and helper tools disclose real inputs and output even with terse native renderers", () => {
  for (const [name, args, input] of [
    ["subagent", { action: "steer", id: "run_123", message: "Focus on the parser" }, "Focus on the parser"],
    ["subagent_supervisor", { action: "reply", requestId: "req_1", message: "Read only" }, "Read only"],
    ["contact_supervisor", { reason: "need_decision", message: "Choose a path" }, "Choose a path"],
    ["bg_wait", { id: "run_123" }, "run_123"],
  ] as const) {
    const renderer = decorateToolResultRenderer({ renderCall: () => new Text(name), renderResult: () => new Text("Opaque status") }, "collapse", name);
    const ctx = context(args);
    const output = result("State updated\nFollow-up: inspect step two");
    const collapsed = plain(renderer.renderResult(output, { expanded: false }, theme, ctx), 45);
    assert.equal(collapsed.length, 1);
    assert.doesNotMatch(collapsed[0], /Follow-up/);
    for (const width of [40, 110]) {
      const expanded = plain(renderer.renderResult(output, { expanded: true }, theme, ctx), width);
      assert.ok(expanded.every((row: string) => visibleWidth(row) <= width));
      assert.match(expanded.join("\n"), /Arguments/);
      assert.ok(expanded.join("\n").includes(input));
      assert.match(expanded.join("\n"), /Follow-up: inspect step two/);
      assert.doesNotMatch(expanded.join("\n"), /Opaque status/);
    }
  }
});

test("todo summaries never reprint counts or checklist items", () => {
  const renderer = createCompactToolRenderers("todo");
  const row = plain(renderer.renderResult(result("Todos updated: 2/5 completed"), {}, theme, context({ todos: [{ content: "secret checklist text" }] })))[0];
  assert.match(row, /Todo list updated$/);
  assert.doesNotMatch(row, /2\/5|secret checklist/);
});

test("a todo failure is not labeled as an update", () => {
  const row = plain(createCompactToolRenderers("todo").renderResult(result("invalid input"), {}, theme, { ...context(), isError: true }))[0];
  assert.match(row, /Todo update failed.*invalid input/);
  assert.doesNotMatch(row, /Todo list updated/);
});

test("test-command outcomes are extracted only from recognized summaries", () => {
  assert.equal(summarizeToolResult("bash", result("# tests 136\n# pass 136\n# fail 0"), false), "136 passed");
  assert.equal(summarizeToolResult("bash", result("# pass 10\n# fail 2"), false), "10 passed · 2 failed");
  assert.equal(summarizeToolResult("bash", result("136 passed, 2 skipped in 2.1s"), false), "136 passed · 2 skipped");
  assert.equal(summarizeToolResult("bash", result("fixture contains 999 passed assertions"), false), "1 output line");
  assert.equal(summarizeToolResult("bash", result(""), false), "Completed · no output");
});

test("failure diagnostics win over pass counts and remain visible when collapsed", () => {
  const output = result("# pass 136\nError: permission denied\nstack trace");
  const rows = plain(createCompactToolRenderers("bash").renderResult(output, {}, theme, { ...context({ command: "npm test" }), isError: true }));
  assert.equal(rows.length, 1);
  assert.match(rows[0], /✕.*permission denied/);
  assert.doesNotMatch(rows[0], /136 passed/);
});

test("native tool mouse routing collapses at the bottom and preserves body interactions", () => {
  const renderer = createCompactToolRenderers("read");
  const tool = new ToolExecutionComponent("read", "tool-1", { path: "a.ts" }, { showImages: false }, renderer, { requestRender() {} }, "/tmp");
  tool.updateResult(result("one\ntwo\nthree"), false);
  assert.equal(plain(tool).filter((line: string) => line.trim()).length, 1);
  tool.handleMouse(mouse(1));
  let rows = plain(tool);
  assert.match(rows[1], /╭.*▾/);
  tool.handleMouse(mouse(2));
  assert.match(plain(tool)[1], /╭.*▾/, "body clicks must not collapse");
  assert.equal(tool.handleMouse(mouse(2, { type: "scroll", direction: "down" })), undefined);
  tool.setExpanded(false);
  assert.equal(plain(tool).filter((line: string) => line.trim()).length, 1);
  tool.setExpanded(true);
  tool.updateResult(result(Array.from({ length: 120 }, (_, i) => `line ${i}`).join("\n")));
  rows = plain(tool);
  const bottom = rows.findIndex((line: string) => line.includes("Collapse ▴"));
  assert(bottom > 120);
  tool.handleMouse(mouse(bottom, { shift: true }));
  assert.match(plain(tool).join("\n"), /line 119/);
  tool.handleMouse(mouse(bottom));
  assert.equal(plain(tool).filter((line: string) => line.trim()).length, 1);
});

test("detail rendering reuses downstream state/components without namespace collisions", () => {
  const seen: any[] = [];
  const child = new Text("details", 0, 0);
  const renderer = decorateToolResultRenderer({ renderResult(_r: any, options: any, _theme: any, ctx: any) { seen.push([options.expanded, ctx.lastComponent, ctx.state]); return child; } }, "collapse", "plugin");
  const ctx = { ...context(), state: { owner: "outer" } };
  const a = renderer.renderResult(result("ok"), { expanded: true }, theme, ctx);
  const b = renderer.renderResult(result("ok"), { expanded: true }, theme, { ...ctx, lastComponent: a });
  assert.equal(a, b);
  assert.equal(seen[1][1], child);
  assert.equal(seen[0][2], seen[1][2]);
  assert.notEqual(seen[0][2], ctx.state);
  assert.equal(ctx.state.owner, "outer");
});

test("frames and summaries fit very narrow widths, CJK and ANSI content", () => {
  const renderer = createCompactToolRenderers("read");
  for (const width of [1, 2, 4, 6, 10, 24, 80]) for (const expanded of [true, false]) {
    const rows = renderer.renderResult(result("你好世界\n\x1b[31mred\x1b[0m\n" + "z".repeat(150)), { expanded }, theme, context({ path: "very/long/你好.ts" })).render(width);
    assert.ok(rows.every((line: string) => visibleWidth(line) <= width), `${width}/${expanded}`);
  }
});

test("rendering doesn't mutate original tool payloads or image attachments", () => {
  const payload = { content: [{ type: "text", text: "hello" }, { type: "image", data: "abc", mimeType: "image/png" }], details: { nested: [1, 2] } };
  const before = JSON.stringify(payload);
  const renderer = createCompactToolRenderers("read");
  plain(renderer.renderResult(payload, {}, theme, context()));
  plain(renderer.renderResult(payload, { expanded: true }, theme, context()));
  assert.equal(JSON.stringify(payload), before);
});

const diagnostics = "⚠️ typescript-language-server:\nsrc/a.ts:1:2 - error: typescript: Broken\nsrc/a.ts:2:1 - warning: typescript: Unused\nsrc/a.ts:3:1 - warning: typescript: Another\ntypescript-language-server: Unversioned server snapshot (best effort, not version-certified).";

test("LSP summary names the server and counts errors/warnings without emoji", () => {
  const summary = diagnosticSummary(diagnostics);
  assert.deepEqual(summary.servers, ["typescript-language-server"]);
  assert.equal(summary.errors, 1); assert.equal(summary.warnings, 2);
  const row = stripTerminalSequences(diagnosticHeading(diagnostics, theme, false));
  assert.match(row, /.*typescript-language-server.*1 error.*2 warnings.*unversioned snapshot/);
  assert.doesNotMatch(row, /\p{Extended_Pictographic}/u);
  assert.doesNotMatch(diagnosticText(diagnostics), /⚠|✅|ℹ/);
  const colored = diagnosticHeading(diagnostics.replace("Broken", "symbol unavailable"), theme, false);
  assert.ok(colored.includes(theme.fg("error", "1 error")));
  assert.ok(colored.includes(theme.fg("warning", "2 warnings")));
  assert.doesNotMatch(stripTerminalSequences(colored), /unavailable|✓/);
});

const luaEmpty = "LSP diagnostics:\n\nℹ️ lua-language-server: no diagnostics reported in the current snapshot";
const luaSilent = "LSP diagnostics:\n\nℹ️ lua-language-server: no diagnostic report received\nlua-language-server: LuaLS did not publish a report; clean files may be silent. This does not certify completed analysis.";

test("only a missing matching LSP renders unavailable", () => {
  const row = stripTerminalSequences(diagnosticHeading("⚠️ LSP diagnostics unavailable: no matching enabled/trusted server for README.md", theme, false));
  assert.match(row, /LSP.*unavailable/);
  assert.doesNotMatch(row, /0 errors|0 warnings|✓/);
  for (const text of [luaSilent, "⚠️ lua-language-server: diagnostics unavailable: no server snapshot for document version 1", ""]) {
    const heading = stripTerminalSequences(diagnosticHeading(text, theme, false));
    assert.match(heading, /no report/);
    assert.doesNotMatch(heading, /unavailable|0 errors|✓/);
  }
});

test("confirmed empty LSP snapshots use the same green check as Todos", () => {
  for (const mode of ["latte", "mocha"]) {
    const palette = loadThemeFromPath(new URL(`../themes/catppuccin-neutral-${mode}.json`, import.meta.url).pathname, "truecolor");
    const check = palette.fg("success", "✓");
    const todos = renderTodoList([{ id: "1", content: "Verified", status: "completed" }], palette);
    assert.ok(todos.render(80).some((line: string) => line.includes(check)));
    for (const note of ["Server snapshot for document version 2.", "Pull snapshot; background analysis may still update it.", "Unversioned server snapshot (best effort, not version-certified)."]) {
      const renderer = createCompactToolRenderers("lsp_diagnostics");
      const card = renderer.renderResult(result(`${luaEmpty}\nlua-language-server: ${note}`), {}, palette, context({ path: "./init.lua" }));
      for (const width of [45, 100]) {
        const [heading] = card.render(width);
        assert.ok(heading.includes(check), `${mode}/${width}: ${heading}`);
        assert.ok(visibleWidth(heading) <= width);
        assert.doesNotMatch(stripTerminalSequences(heading), /0 errors|0 warnings|unavailable/);
      }
    }
  }
});

test("ambiguous, skipped or partial LSP snapshots never show a clean check", () => {
  for (const [suffix, label] of [
    ["lua-language-server: Cached snapshot for unchanged file contents", /cached snapshot/],
    ["lua-language-server: Unversioned snapshot after close/open; may be a transient teardown clear.", /unversioned snapshot/],
    ["lua-language-server: Stale snapshot", /stale/],
    ["other-ls: no diagnostic report received", /no report/],
    ["other-ls: skipped file.lua; file exceeds maxFileSizeBytes (2048)", /skipped/],
    ["other-ls: unavailable (server exited); retry after a delay", /no report/],
    ["… 1 more diagnostics", /partial list/],
  ] as const) {
    const row = stripTerminalSequences(diagnosticHeading(`${luaEmpty}\n${suffix}`, theme, false));
    assert.match(row, label);
    assert.doesNotMatch(row, /unavailable|0 errors|0 warnings|✓/);
  }
});

test("truncated diagnostic lists expose lower bounds rather than invented totals", () => {
  const row = stripTerminalSequences(diagnosticHeading(diagnostics + "\n… 35 more diagnostics", theme, false));
  assert.match(row, /≥1 error.*≥2 warnings.*partial list/);
});

test("diagnostic tool results share the same compact summary and complete list", () => {
  const renderer = createCompactToolRenderers("lsp_diagnostics");
  const rows = plain(renderer.renderResult(result(diagnostics), {}, theme, context({ path: "src/a.ts" })));
  assert.equal(rows.length, 1);
  assert.match(rows[0], /1 error.*2 warnings/);
  const expanded = plain(renderer.renderResult(result(diagnostics), { expanded: true }, theme, context({ path: "src/a.ts" }))).join("\n");
  assert.match(expanded, /src\/a.ts:3:1/);
  assert.doesNotMatch(expanded, /⚠|✅/);
});

test("automatic diagnostic messages click-toggle without a native tool MouseRegion", () => {
  const renderNotice = createDiagnosticNoticeRenderer();
  const message = { role: "custom", customType: "pi-lsp-diagnostics", content: "", details: { path: "a.ts", summary: diagnostics } };
  const component = new CustomMessageComponent(message, renderNotice);
  assert.equal(plain(component).filter((line: string) => line.trim()).length, 1);
  component.handleMouse(mouse(1));
  assert.match(plain(component)[1], /╭.*▾/);
  component.handleMouse(mouse(2));
  assert.match(plain(component)[1], /╭.*▾/);
  component.invalidate();
  assert.match(plain(component)[1], /╭.*▾/, "manual state survives custom-message rebuild");
  component.handleMouse(mouse(1));
  assert.equal(plain(component).filter((line: string) => line.trim()).length, 1);
  component.setExpanded(true);
  assert.match(plain(component)[1], /╭.*▾/);
  component.setExpanded(false);
  assert.equal(plain(component).filter((line: string) => line.trim()).length, 1);
});


test("structured metadata produces outcomes rather than provider banners", () => {
  assert.equal(summarizeToolResult("web_search", { ...result("**Providers used:** openai"), details: { totalResults: 10, successfulQueries: 2 } }, false), "10 results · 2 queries");
  assert.equal(summarizeToolResult("fetch_content", { ...result("> canonical source"), details: { title: "Changelog", successful: 1, urlCount: 1 } }, false), "Changelog · 1/1 pages fetched");
  assert.equal(summarizeToolResult("tool_search", { ...result("Loaded tools"), details: { loaded: ["a", "b"] } }, false), "2 tools loaded");
  assert.equal(summarizeToolResult("session_search", { ...result("Found sessions"), details: { resultCount: 3 } }, false), "3 sessions");
  assert.equal(summarizeToolResult("edit", { details: { linesAdded: 4, linesRemoved: 2 } }, false), "+4 −2");
});

test("inline summaries omit zero counts inferred from native and patch diffs", () => {
  assert.equal(summarizeToolResult("edit", { details: { diff: "+1 new line" } }, false), "+1");
  assert.equal(summarizeToolResult("apply_patch", { details: { result: { applied: [{ diff: "--- a.ts\n+++ a.ts\n-old line" }] } } }, false), "−1");
  assert.equal(summarizeToolResult("edit", { details: { diff: " 1 unchanged" } }, false), "Updated");
});

test("unknown arguments are omitted from summaries but retained in expanded details", () => {
  const renderer = createCompactToolRenderers("future_tool");
  const ctx = context({ token: "do-not-show-by-default", document: "whole document" });
  const collapsed = plain(renderer.renderResult(result("Done"), {}, theme, ctx)).join("\n");
  assert.doesNotMatch(collapsed, /do-not-show|whole document/);
  const expanded = plain(renderer.renderResult(result("Done"), { expanded: true }, theme, ctx)).join("\n");
  assert.match(expanded, /do-not-show-by-default/);
  assert.match(expanded, /whole document/);
});

test("narrow summaries retain the outcome ahead of a very long path", () => {
  const ctx = context({ path: "/some/very/long/path/".repeat(10) + "file.ts" });
  const row = plain(createCompactToolRenderers("read").renderResult(result("a\nb\nc"), {}, theme, ctx), 45)[0];
  assert.match(row, /3 lines/);
  assert.ok(visibleWidth(row) <= 45);
});

test("mixed patches retain all downstream details instead of just new files", () => {
  const renderer = decorateToolResultRenderer({ renderResult() { return new Text("ADDED a.ts\nUPDATED b.ts\nFULL PATCH", 0, 0); } }, "collapse", "apply_patch");
  const payload = { details: { _type: "applyPatchInfo", result: { applied: [{ action: "add", path: "a.ts", newContent: "new" }, { action: "update", path: "b.ts" }] } } };
  const rows = plain(renderer.renderResult(payload, { expanded: true }, theme, context())).join("\n");
  assert.match(rows, /ADDED a.ts/); assert.match(rows, /UPDATED b.ts/); assert.match(rows, /FULL PATCH/);
});

test("expanded file tool output reflows long lines without hiding their tails", () => {
  const old = "a".repeat(420) + "OLD_TAIL";
  const next = "界".repeat(250) + "NEW_TAIL";
  const cases = [
    { name: "read", payload: result(`${next}\nnext line`) },
    { name: "write", payload: { ...result("Updated"), details: { filePath: "wide.txt", oldContent: old, newContent: next } } },
    { name: "edit", payload: { ...result("Edited"), details: { patch: `@@ -1 +1 @@\n-${old}\n+${next}\n` } } },
    { name: "apply_patch", payload: { ...result("Applied"), details: { _type: "applyPatchInfo", result: { applied: [
      { action: "update", path: "wide.txt", oldContent: old, newContent: next },
      { action: "move", path: "a.txt", movePath: "b.txt" },
    ] } } } },
  ];
  for (const { name, payload } of cases) {
    const renderer = decorateToolResultRenderer({ renderResult() { return new Text("CLIPPED PREVIEW", 0, 0); } }, "collapse", name);
    const card = renderer.renderResult(payload, { expanded: true }, theme, context({ path: "wide.txt", offset: 72 }));
    for (const width of [38, 100, 55]) {
      const rows = card.render(width);
      assert.ok(rows.every((line: string) => visibleWidth(line) <= width), name);
      const text = rows.map(stripTerminalSequences).join("\n");
      // A terminal-width boundary may land *inside* the marker.
      const rejoined = rows.map((line: string) => stripTerminalSequences(line).replace(/^.*?│(?:\s*\d*\s*│)?\s*/, "").replace(/\s*│\s*$/, "").trim()).join("");
      assert.match(rejoined, /NEW_TAIL/, name);
      assert.doesNotMatch(text, /CLIPPED PREVIEW/, name);
      if (name === "read") {
        assert.match(text, /72 │/);
        assert.match(text, /73 │ next line/);
        assert.equal(text.match(/72 │/g)?.length, 1);
      } else {
        assert.match(rejoined, /OLD_TAIL/, name);
      }
    }
  }
});

test("new-file expansion retains appended diagnostics/provenance", () => {
  const payload = { ...result("File written\nCached snapshot; dependencies may have changed"), details: { _type: "new", content: "const x = 1", filePath: "x.ts" } };
  const rows = plain(createCompactToolRenderers("write").renderResult(payload, { expanded: true }, theme, context())).join("\n");
  assert.match(rows, /const x = 1/); assert.match(rows, /Cached snapshot/);
});

test("a broken detail renderer degrades to full raw output, not an empty card", () => {
  const renderer = decorateToolResultRenderer({ renderCall() { throw new Error("call renderer"); }, renderResult() { throw new Error("result renderer"); } }, "collapse", "plugin");
  const rows = plain(renderer.renderResult(result("first\nlast"), { expanded: true }, theme, context({ query: "retain me" }))).join("\n");
  assert.match(rows, /retain me/); assert.match(rows, /raw output follows/); assert.match(rows, /first/); assert.match(rows, /last/);
});

test("expanded tool payloads use Markdown, JSON and shell syntax without reinterpreting terminal logs", () => {
  const markdown = "# Results\n\n**Rendered prose**\n\n```ts\nconst example = 42;\n```";
  const renderer = decorateToolResultRenderer({ renderResult: () => new Text(markdown, 0, 0) }, "collapse", "mcp__docs__lookup");
  const md = renderer.renderResult(result(markdown), { expanded: true }, theme, context()).render(100) as string[];
  const prose = md.map(stripTerminalSequences).join("\n");
  assert.match(prose, /Rendered prose/);
  assert.doesNotMatch(prose, /\*\*Rendered prose\*\*/);
  assert.ok(md.some(line => line.includes(theme.getFgAnsi("syntaxKeyword") + "const")));
  const native = new Container();
  native.addChild(new Text("Native timing info", 0, 0));
  native.addChild(new Text('{"value": 42}', 0, 0));
  const structured = decorateToolResultRenderer({ renderResult: () => native }, "collapse", "codemode");
  const json = structured.renderResult({ content: [{ type: "text", text: "Script completed\nWall time 0.1 seconds\nOutput:\n" }, ...result('{"value": 42}').content] }, { expanded: true }, theme, context()).render(100) as string[];
  assert.match(json.map(stripTerminalSequences).join("\n"), /Native timing info/);
  assert.ok(json.some(line => line.includes(theme.getFgAnsi("syntaxNumber") + "42")));
  const bash = createCompactToolRenderers("bash").renderResult(result("# literal heading\n**literal**"), { expanded: true }, theme, context({ command: "printf 'here'" })).render(100) as string[];
  assert.ok(bash.some(line => line.includes(theme.getFgAnsi("syntaxString") + "'here'")));
  assert.match(bash.map(stripTerminalSequences).join("\n"), /\*\*literal\*\*/);
});

test("Bash previews and expanded commands use distinct syntax roles in both themes", () => {
  const command = `MODE=dev rg --glob='*.ts' -n "$USER" src | sort -u 2>errors.log # note`;
  const renderer = createCompactToolRenderers("bash");
  const ctx = context({ command });
  for (const appearance of ["latte", "mocha"]) {
    const palette = loadThemeFromPath(new URL(`../themes/catppuccin-neutral-${appearance}.json`, import.meta.url).pathname, "truecolor");
    const previewTokens = [palette.fg("syntaxFunction", "rg"), palette.fg("syntaxType", "--glob"), palette.fg("syntaxString", "'*.ts'")];
    for (const pending of [true, false]) {
      const card = pending ? renderer.renderCall(ctx.args, palette, { ...ctx, isPartial: true })
        : renderer.renderResult(result("plain stdout"), { expanded: false }, palette, ctx);
      const rows = card.render(120) as string[];
      assert.equal(rows.length, 1);
      for (const token of previewTokens) assert.ok(rows[0].includes(token));
      assert.ok(visibleWidth(card.render(32)[0]) <= 32);
    }
    const card = renderer.renderResult(result("plain stdout"), { expanded: true }, palette, ctx);
    const rows = card.render(120) as string[];
    assert.match(stripTerminalSequences(rows[1]), /\$ MODE=dev rg .* \| sort -u 2>errors\.log # note/);
    assert.doesNotMatch(stripTerminalSequences(rows[0]), /--glob/);
    for (const token of [...previewTokens, palette.fg("syntaxVariable", "MODE"), palette.fg("syntaxVariable", "$USER"),
      palette.fg("syntaxOperator", "|"), palette.fg("syntaxOperator", "2>"),
      palette.fg("syntaxFunction", "sort"), palette.fg("syntaxComment", "# note")]) {
      assert.ok(rows[1].includes(token), `Missing ${JSON.stringify(token)} in ${appearance}`);
    }
    assert.ok(card.render(32).every((line: string) => visibleWidth(line) <= 32));
    const otherTool = toolArguments("mcp__terminal__run", { command }, palette);
    for (const token of previewTokens) assert.ok(otherTool.render(120).some(line => line.includes(token)));
  }
});

test("shell highlighting preserves quoted literals, escaped text, continuations and compound input", () => {
  const source = [String.raw`if test -n "$HOME"; then`, "  " + String.raw`printf '%s\n' 'a|b # literal' "\$USER $HOME" -- --literal` + " \\",
    String.raw`    x\&y x#y`, "fi"].join("\n");
  const lines = shellCommandLines(source, theme);
  assert.equal(lines.map(stripTerminalSequences).join("\n"), source);
  assert.ok(lines[0].includes(theme.fg("syntaxKeyword", "if")));
  assert.ok(lines[1].includes(theme.fg("syntaxString", "'a|b # literal'")));
  assert.ok(!lines[1].includes(theme.fg("syntaxVariable", "$USER")));
  assert.ok(lines[1].includes(theme.fg("syntaxVariable", "$HOME")));
  assert.ok(!lines[1].includes(theme.fg("syntaxType", "--literal")));
  assert.ok(lines[2].includes(theme.fg("text", "x#y")));
  for (const command of ["cat <<'EOF'\ntext | literal\nEOF\necho done", 'echo "$(printf %s test)"', `printf '\u001b[31mred\u001b[0m'`]) {
    assert.equal(shellCommandLines(command, theme).map(stripTerminalSequences).join("\n"), stripTerminalSequences(command));
    assert.ok(!shellCommandLines(command, theme).join("\n").includes("\u001b[31m"));
  }
});

test("expanded tools wrap full paths, commands and change lines; the summary remains one row", () => {
  const path = `nested/${"界".repeat(28)}${"q".repeat(80)}_path_tail.ts`;
  const edit = decorateToolResultRenderer({ renderCall: () => new Text("edit nested/…", 0, 0) }, "collapse", "edit");
  const word = `${"abc".repeat(50)}_edit_tail`;
  const changed = { ...result("Updated"), details: { patch: `--- ${path}\n+++ ${path}\n@@ -1 +1 @@\n-before\n+${word}\n` } };
  const bash = createCompactToolRenderers("bash");
  const token = `${"z".repeat(135)}_command_tail`;
  for (const width of [26, 67]) {
    for (const [renderer, output, args, expected, marker] of [
      [edit, changed, { path }, word, "+"],
      [bash, result("no stdout"), { command: `printf '%s' '${token}'` }, token, "$"],
    ] as const) {
      const compact = renderer.renderResult(output, { expanded: false }, theme, context(args));
      assert.equal(compact.render(width).length, 1);
      assert.doesNotMatch(plain(compact, width).join(""), /_command_tail|_edit_tail|_path_tail/);
      const card = renderer.renderResult(output, { expanded: true }, theme, context(args));
      const rows: string[] = plain(card, width);
      assert.ok(rows.every(row => visibleWidth(row) <= width));
      const text = rows.slice(1, -1).map(row => row.trim().replace(/^│|│$/gu, "").trim()).join("");
      assert.ok(text.includes(expected), text);
      assert.ok(rows.some(row => row.trimStart().slice(1).trimStart().startsWith(marker)));
      if (renderer === edit) assert.ok(text.includes(path));
    }
  }
});

test("an LSP execution failure is distinct from an unavailable filetype", () => {
  const rows = plain(createCompactToolRenderers("lsp_diagnostics").renderResult(result("Error: server disconnected"), {}, theme, { ...context(), isError: true })).join("\n");
  assert.match(rows, /failed/);
  assert.doesNotMatch(rows, /unavailable|0 errors|✓/);
});

test("skill reads and slash invocations use blue clickable tool summaries", () => {
  const skillPath = "/project/.agents/skills/example/SKILL.md";
  const renderer = createCompactToolRenderers("read");
  const row = renderer.renderResult(result("first\nsecond"), {}, theme, context({ path: skillPath })).render(100)[0];
  assert.ok(row.includes(theme.fg("mdLink", theme.bold("Skill / example"))));
  assert.match(stripTerminalSequences(row), / Skill \/ example.*2 lines/);
  const restore = installSkillCards(SkillInvocationMessageComponent, () => theme);
  try {
    const skill = new SkillInvocationMessageComponent({ name: "example", location: skillPath, content: "Full skill instructions", userMessage: "" });
    let rows = plain(skill);
    const heading = rows.findIndex((line: string) => line.includes(" Skill / example"));
    assert.ok(heading >= 0);
    assert.doesNotMatch(rows.join("\n"), /Full skill instructions/);
    skill.handleMouse(mouse(heading));
    rows = plain(skill);
    const body = rows.findIndex((line: string) => line.includes("Full skill instructions"));
    assert.ok(body > heading);
    skill.handleMouse(mouse(body));
    assert.match(plain(skill).join("\n"), /Full skill instructions/);
    skill.handleMouse(mouse(rows.findIndex((line: string) => line.includes("Collapse ▴"))));
    assert.doesNotMatch(plain(skill).join("\n"), /Full skill instructions/);
  } finally {
    restore();
  }
});

test("codemode MCP methods show live status and have independent tool-style cards", () => {
  const renderer = decorateCodemodeRenderer(undefined);
  const tool = new ToolExecutionComponent("codemode", "parent", { code: "return 42;" }, {}, renderer, { requestRender() {} } as any, "/project");
  const calls = [{ name: "mcp__docs__lookup", args: '{"query":"Pi","secretDetail":"detail text"}', status: "running" }];
  tool.updateResult({ ...result("Script output"), details: { calls } }, true);
  assert.match(plain(tool).join("\n"), /  docs \/ lookup.*Pi/);
  tool.updateResult({ ...result("Script output"), details: { calls: calls.map((call) => ({ ...call, status: "ok" })) } });
  let rows = plain(tool);
  const heading = rows.findIndex((line: string) => line.includes("docs / lookup"));
  assert.match(rows[heading], /▸.*docs \/ lookup.*Completed/);
  assert.doesNotMatch(rows.join("\n"), /detail text/);
  tool.handleMouse(mouse(heading));
  rows = plain(tool);
  const body = rows.findIndex((line: string) => line.includes("detail text"));
  assert.ok(body > heading);
  tool.handleMouse(mouse(body));
  assert.match(plain(tool).join("\n"), /detail text/);
  tool.handleMouse(mouse(rows.findIndex((line: string) => line.includes("Collapse ▴"))));
  assert.doesNotMatch(plain(tool).join("\n"), /detail text/);
});
