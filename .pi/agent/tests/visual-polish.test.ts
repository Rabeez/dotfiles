import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { before } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, Text, TruncatedText, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { loadThemeFromPath } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";

import visualPolish, {
  CollapsibleToolResultComponent,
  activityMessage,
  createCompactToolRenderers,
  colorizeSubagentRoles,
  decorateCodeFenceLanguage,
  decorateToolResultRenderer,
  fitFooterLine,
  footerLayout,
  footerSections,
  formatToolArguments,
  highlightedBashCall,
  installMarkdownLineNumbers,
  installQueuedMessageColors,
  installScrollToEndPill,
  languageIcon,
  modeCapsule,
  numberCodeLines,
  numberedNewFileResult,
  numberedReadResult,
  numberRenderedMarkdownCode,
  renderLspDiagnosticNotice,
  summarizeToolResult,
  toolDisplayName,
  toolResultPolicy,
  withToolTitleColor,
} from "../extensions/visual-polish.ts";

const theme = {
  bold: (text: string) => text,
  fg: (_token: string, text: string) => text,
};

// Pi's syntax highlighter uses the global theme, not the renderer's theme stub.
before(() => initTheme(undefined, false));

test("tool labels and arguments keep human-readable context", () => {
  assert.equal(toolDisplayName("mcp__example__search_entities"), "example / search entities");
  assert.equal(toolDisplayName("lsp_diagnostics"), "LSP diagnostics");
  assert.equal(formatToolArguments("read", { path: "/tmp/file.ts", offset: 10, limit: 20 }), "/tmp/file.ts:10–29");
  assert.equal(formatToolArguments("grep", { pattern: "registerTool", path: "src" }), "“registerTool” · src");
});

test("compact tool renderer swaps pending rows for terminal result rows", () => {
  const renderers = createCompactToolRenderers("read");
  const pending = renderers.renderCall({ path: "README.md" }, theme, { isPartial: true });
  assert.match(pending.render(80)[0], /◐ Read  README\.md/);

  const completedCall = renderers.renderCall({ path: "README.md" }, theme, { isPartial: false });
  assert.deepEqual(completedCall.render(80), []);

  const result = { content: [{ type: "text", text: "one\ntwo\nthree" }] };
  const completed = renderers.renderResult(result, { expanded: false, isPartial: false }, theme, {
    args: { path: "README.md" },
    isError: false,
  });
  assert.match(completed.render(80)[0], /✓ Read  README\.md  · 3 lines/);
});

test("tool title foreground follows status without recoloring other tokens", () => {
  const statusTheme = {
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
    bold: (text: string) => text,
  };
  assert.equal(withToolTitleColor(statusTheme, "success").fg("toolTitle", "Read"), "<success>Read</success>");
  assert.equal(withToolTitleColor(statusTheme, "error").fg("toolTitle", "Edit"), "<error>Edit</error>");
  assert.equal(withToolTitleColor(statusTheme, "warning").fg("muted", "path"), "<muted>path</muted>");
  assert.equal(withToolTitleColor(statusTheme, "warning").fg("muted", "Click to expand"), "<accent>Click to expand</accent>");
});

test("bash calls syntax-highlight commands and wraps native result renderers", () => {
  const rendered = highlightedBashCall({ command: "if true; then\n  printf '%s\\n' ok\nfi" }, theme);
  const lines = rendered.render(100).map(stripTerminalSequences);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^\$ if true; then/);
  assert.match(lines[1], /printf/);

  let resolver: ((toolName: string, next: () => any) => any) | undefined;
  visualPolish({
    on() {},
    registerCommand() {},
    registerToolRenderer(value: typeof resolver) { resolver = value; },
    events: { on() { return () => {}; } },
  });
  const downstreamResult = { render: () => ["native result"], invalidate() {} };
  const renderer = resolver?.("bash", () => ({ renderResult: () => downstreamResult }));
  const result = renderer.renderResult({}, { expanded: false }, theme, { isError: false });
  assert.ok(result instanceof CollapsibleToolResultComponent);
  assert.deepEqual(result.render(80), ["native result"]);
});

test("activity line keeps the passive interrupt hint dim and promotes confirmation", () => {
  const taggedTheme = { fg: (token: string, text: string) => `<${token}>${text}</${token}>` };
  assert.equal(
    activityMessage(taggedTheme, "Streaming", "medium", 68),
    "Streaming · medium · 68s · <dim>esc interrupt</dim>",
  );
  assert.equal(
    activityMessage(taggedTheme, "Streaming", "medium", 68, true),
    "Streaming · medium · 68s · <warning>esc again</warning>",
  );
});

test("jump-to-bottom indicator keeps its label and renders as a teal pill", () => {
  const original = () => "\x1b[2m ↓ Jump to latest message · ctrl+end \x1b[0m";
  const tui: any = { scrollToEndIndicator: original };
  const pillTheme = {
    colors: { thinkingMedium: "#94e2d5", userMessageBg: "#1e1e2e" },
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
    style: (text: string, style: any) => `<fg=${style.fg};bg=${style.bg};bold=${style.bold}>${text}</>`,
  };
  const restore = installScrollToEndPill(tui, pillTheme);
  assert.equal(
    tui.scrollToEndIndicator(),
    "<thinkingMedium></thinkingMedium><fg=#1e1e2e;bg=#94e2d5;bold=true> ↓ Jump to latest message · ctrl+end </><thinkingMedium></thinkingMedium>",
  );
  restore();
  assert.equal(tui.scrollToEndIndicator, original);
});

test("queued message labels use the accent treatment", () => {
  const taggedTheme = {
    bold: (text: string) => `<b>${text}</b>`,
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
  };
  const restore = installQueuedMessageColors(taggedTheme);
  try {
    const output = new TruncatedText("Follow-up: check the tests").render(120).join("\n");
    assert.match(output, /<b><accent>Follow-up:<\/accent><\/b>/);
    assert.match(output, /<muted>check the tests<\/muted>/);
  } finally {
    restore();
  }
});

test("tool result cards cap collapsed output and expose mouse expansion hints", () => {
  const inner = {
    render: () => Array.from({ length: 12 }, (_, index) => `line ${index + 1}`),
    invalidate() {},
  };
  const card = new CollapsibleToolResultComponent(inner, theme, 8);
  card.update(inner, theme, false, 8);
  const collapsed = card.render(80);
  assert.equal(collapsed.length, 9);
  assert.equal(collapsed[0], "line 1");
  assert.equal(collapsed[3], "line 4");
  assert.match(collapsed[4], /4 lines hidden · Click to expand/);
  assert.equal(collapsed[5], "line 9");
  assert.equal(collapsed.at(-1), "line 12");

  card.update(inner, theme, true, 8);
  const expanded = card.render(80);
  assert.equal(expanded.length, 13);
  assert.equal(expanded[11], "line 12");
  assert.match(expanded.at(-1) ?? "", /Click to collapse/);
});

test("tool result cards stay inert when their complete output fits", () => {
  const inner = {
    render: () => ["one", "two"],
    invalidate() {},
  };
  const card = new CollapsibleToolResultComponent(inner, theme, 8);
  card.update(inner, theme, true, 8);
  assert.deepEqual(card.render(80), ["one", "two"]);
  assert.deepEqual(card.handleMouse({ type: "click", button: "left", x: 0, y: 0 }), {
    handled: true,
    render: false,
  });
});

test("collapsible tool results preserve downstream component reuse and child mouse handling", () => {
  const child = {
    render: () => ["one"],
    handleMouse: () => ({ handled: true, render: true }),
    invalidate() {},
  };
  const seenLast: unknown[] = [];
  const seenExpanded: unknown[] = [];
  const renderer = decorateToolResultRenderer({
    renderResult(_result: unknown, options: any, _theme: unknown, context: any) {
      seenLast.push(context.lastComponent);
      seenExpanded.push(options.expanded);
      return context.lastComponent ?? child;
    },
  });
  const context = { lastComponent: undefined };
  const first = renderer.renderResult({}, { expanded: false }, theme, context);
  const second = renderer.renderResult({}, { expanded: true }, theme, { lastComponent: first });
  assert.equal(first, second);
  assert.deepEqual(seenLast, [undefined, child]);
  assert.deepEqual(seenExpanded, [true, true]);
  const mouseResult = first.handleMouse({ type: "click", button: "left", x: 0, y: 0 });
  assert.equal(mouseResult.handled, true);
  assert.equal(mouseResult.render, true);
});

test("tool result policy routes every tool through standardized collapsing", () => {
  for (const name of [
    "write", "edit", "apply_patch", "bash", "subagent", "question", "todo",
    "read", "lsp_diagnostics", "grep", "mcp__jira__search",
  ]) assert.equal(toolResultPolicy(name), "collapse");

  const seen: boolean[] = [];
  const renderer = {
    renderResult(_result: unknown, options: any) {
      seen.push(options.expanded);
      return { render: () => ["result"], invalidate() {} };
    },
  };
  decorateToolResultRenderer(renderer, "collapse").renderResult({}, { expanded: false }, theme, { isError: false });
  assert.deepEqual(seen, [true]);
});

test("image tool results bypass line slicing", () => {
  const native = { render: () => ["image"], invalidate() {} };
  const renderer = decorateToolResultRenderer({ renderResult: () => native });
  const result = { content: [{ type: "image", data: "abc", mimeType: "image/png" }] };
  assert.equal(renderer.renderResult(result, { expanded: false }, theme, { isError: false }), native);
});

test("unknown tools without renderers still use standardized collapsing", () => {
  let resolver: ((toolName: string, next: () => any) => any) | undefined;
  visualPolish({
    on() {},
    registerCommand() {},
    registerToolRenderer(value: typeof resolver) { resolver = value; },
    registerMessageRenderer() {},
    events: { on() { return () => {}; } },
  });
  const renderer = resolver?.("future_plugin_tool", () => undefined);
  const result = {
    content: [{ type: "text", text: Array.from({ length: 12 }, (_, index) => `output ${index + 1}`).join("\n") }],
  };
  const collapsed = renderer.renderResult(result, { expanded: false }, theme, {
    isError: false,
    lastComponent: undefined,
  }).render(100);
  assert.match(collapsed[4], /4 lines hidden · Click to expand/);
  assert.equal(collapsed.at(-1)?.trimEnd(), "output 12");
});

test("automatic LSP notices use the standardized head-middle-tail component", () => {
  const message = {
    details: {
      path: "/tmp/example.ts",
      summary: Array.from({ length: 12 }, (_, index) => `diagnostic ${index + 1}`).join("\n"),
    },
  };
  const collapsed = renderLspDiagnosticNotice(message, { expanded: false }, theme).render(100);
  assert.equal(collapsed.length, 9);
  assert.match(collapsed[0], /LSP diagnostics.*example\.ts/);
  assert.match(collapsed[3], /diagnostic 3/);
  assert.match(collapsed[4], /5 lines hidden · Click to expand/);
  assert.match(collapsed[5], /diagnostic 9/);
  assert.match(collapsed.at(-1) ?? "", /diagnostic 12/);

  const expanded = renderLspDiagnosticNotice(message, { expanded: true }, theme).render(100);
  assert.match(expanded.at(-2) ?? "", /diagnostic 12/);
  assert.match(expanded.at(-1) ?? "", /Click to collapse/);
});

test("registered read renderer previews eight lines and expands through Pi's click control", () => {
  let resolver: ((toolName: string, next: () => any) => any) | undefined;
  const pi = {
    on() {},
    registerCommand() {},
    registerToolRenderer(value: typeof resolver) { resolver = value; },
    events: { on() { return () => {}; } },
  };
  visualPolish(pi);
  assert.ok(resolver);

  const renderer = resolver("read", () => undefined);
  const result = {
    content: [{ type: "text", text: Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n") }],
  };
  const context = { args: { path: "sample", offset: 10 }, isError: false, lastComponent: undefined };
  const collapsed = renderer.renderResult(result, { expanded: false, isPartial: false }, theme, context);
  const collapsedLines = collapsed.render(100);
  assert.equal(collapsedLines.length, 9);
  assert.match(collapsedLines[0], /✓ Read/);
  assert.match(collapsedLines[1], /10 │ line 1/);
  assert.match(collapsedLines[4] ?? "", /5 lines hidden · Click to expand/);
  assert.match(collapsedLines.at(-1) ?? "", /21 │ line 12/);
  assert.equal(collapsed.handleMouse({ type: "click", button: "left", x: 0, y: 0 }), undefined);

  const expanded = renderer.renderResult(result, { expanded: true, isPartial: false }, theme, {
    ...context,
    lastComponent: collapsed,
  });
  const expandedLines = expanded.render(100);
  assert.equal(expanded, collapsed);
  assert.match(expandedLines.at(-2) ?? "", /21 │ line 12/);
  assert.match(expandedLines.at(-1) ?? "", /Click to collapse/);
});

test("logical code lines receive aligned line-number gutters", () => {
  assert.deepEqual(numberCodeLines(["alpha", "beta"], 9), [" 9 │ alpha", "10 │ beta"]);
  assert.deepEqual(numberRenderedMarkdownCode([
    "┌─ typescript",
    "  const a = 1;",
    "  const b = 2;",
    "└─",
    "",
  ], "const a = 1;\nconst b = 2;"), [
    "┌─ typescript",
    "  1 │ const a = 1;",
    "  2 │ const b = 2;",
    "└─",
    "",
  ]);
});

test("shared Markdown rendering numbers fenced code blocks", () => {
  const identity = (text: string) => text;
  const restore = installMarkdownLineNumbers();
  try {
    const markdown = new Markdown("```ts\nconst a = 1;\nconst b = 2;\n```", 0, 0, {
      heading: identity,
      link: identity,
      linkUrl: identity,
      code: identity,
      codeBlock: identity,
      codeBlockBorder: identity,
      quote: identity,
      quoteBorder: identity,
      hr: identity,
      listBullet: identity,
      bold: identity,
      italic: identity,
      strikethrough: identity,
      underline: identity,
    });
    const output = markdown.render(80).join("\n");
    assert.match(output, /``` ts/);
    assert.match(output, /1 │ const a = 1;/);
    assert.match(output, /2 │ const b = 2;/);
  } finally {
    restore();
  }
});

test("code fence labels use Nerd Font language icons without separate color styling", () => {
  assert.equal(languageIcon("python"), "");
  assert.equal(languageIcon("YAML"), "");
  assert.equal(languageIcon("unknown-language"), "");
  assert.deepEqual(
    decorateCodeFenceLanguage(["<border>```python</border>", "  pass", "```"], "python"),
    ["<border>``` python</border>", "  pass", "```"],
  );
  const unchanged = ["```", "text", "```"];
  assert.equal(decorateCodeFenceLanguage(unchanged, ""), unchanged);
});

test("expanded reads honor source offsets and leave notices outside the gutter", () => {
  const component = numberedReadResult({
    content: [{ type: "text", text: "const a = 1;\nconst b = 2;\n\n[8 more lines in file. Use offset=12 to continue.]" }],
  }, theme, {
    args: { path: "sample.ts", offset: 10 },
    isError: false,
  }, true);
  const output = component.render(100).join("\n");
  assert.match(output, /10 │/);
  assert.match(output, /11 │/);
  assert.match(output, /\[8 more lines in file/);
  assert.doesNotMatch(output, /12 │ \[8 more lines/);
});

test("new write and apply-patch files render numbered previews", () => {
  const write = numberedNewFileResult("write", {
    details: { _type: "new", content: "one\ntwo", filePath: "sample.ts" },
  }, theme).render(80).join("\n");
  const patch = numberedNewFileResult("apply_patch", {
    details: {
      _type: "applyPatchInfo",
      result: { applied: [{ action: "add", path: "sample.ts", newContent: "one\ntwo" }] },
    },
  }, theme).render(80).join("\n");
  assert.match(write, /1 │/);
  assert.match(write, /2 │/);
  assert.match(patch, /1 │/);
  assert.match(patch, /2 │/);
});

test("new-file previews use the standardized collapsible card", () => {
  let resolver: ((toolName: string, next: () => any) => any) | undefined;
  const pi = {
    on() {},
    registerCommand() {},
    registerToolRenderer(value: typeof resolver) { resolver = value; },
    events: { on() { return () => {}; } },
  };
  visualPolish(pi);
  const renderer = resolver?.("write", () => ({
    renderCall: () => new Text("native call", 0, 0),
    renderResult: () => new Text("native result", 0, 0),
  }));
  const content = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join("\n");
  const result = { details: { _type: "new", content, filePath: "plan" } };
  const context = { isError: false, lastComponent: undefined };

  const collapsed = renderer.renderResult(result, { expanded: false, isPartial: false }, theme, context);
  const collapsedLines = collapsed.render(100);
  assert.equal(collapsedLines.length, 9);
  assert.match(collapsedLines[4] ?? "", /13 lines hidden · Click to expand/);
  assert.match(collapsedLines.at(-1) ?? "", /20 │ line 20/);

  const expanded = renderer.renderResult(result, { expanded: true, isPartial: false }, theme, {
    ...context,
    lastComponent: collapsed,
  });
  assert.equal(expanded, collapsed);
  assert.match(expanded.render(100).at(-2) ?? "", /20 │ line 20/);
  assert.match(expanded.render(100).at(-1) ?? "", /Click to collapse/);
});

test("tool failures preserve the first useful diagnostic", () => {
  const result = { content: [{ type: "text", text: "permission denied\nstack details" }] };
  assert.equal(summarizeToolResult("mcp__jira__edit", result, true), "permission denied");
});

test("footer fitting preserves right-side model state", () => {
  const line = fitFooterLine("PI very-long-project-name", "openai/gpt-5.6-sol · high", 42);
  assert.equal(visibleWidth(line), 42);
  assert.match(line, /openai\/gpt-5\.6-sol · high$/);
});

test("compact footer keeps context and model while dropping detailed status", () => {
  const theme = {
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
    getThinkingBorderColor: (level: string) => (text: string) => `<thinking=${level}>${text}</thinking>`,
  };
  const common = {
    sidebarVisible: false,
    mode: "BUILD delegate",
    location: "~/Programming/project (main)",
    statuses: "$1.23 · quota 80%",
    autoApproveIndicator: "<warning>󱐋</warning>",
    controlIndicator: "<error>ctrl+c again to exit</error>",
    context: "42% ctx",
    contextToken: "muted",
    provider: "openai",
    model: "gpt-5.6-sol",
    thinking: "high",
  };
  const compact = footerLayout(theme, { ...common, compact: true });
  assert.equal(compact.left, "BUILD delegate");
  assert.match(compact.right, /42% ctx/);
  assert.match(compact.right, /gpt-5\.6-sol/);
  assert.match(compact.right, /󱐋/);
  assert.match(compact.right, /ctrl\+c again to exit/);
  assert.doesNotMatch(`${compact.left}${compact.right}`, /\$1\.23|quota|openai|high|Programming|main/);

  const full = footerLayout(theme, { ...common, compact: false });
  assert.match(full.left, /Programming\/project \(main\)/);
  assert.match(full.left, /\$1\.23 · quota 80%/);
  assert.match(full.right, /󱐋/);
  assert.match(full.right, /openai\/gpt-5\.6-sol/);
  assert.match(full.right, /high/);
});

test("build and plan capsules have fixed width and distinct OpenCode colors", () => {
  const capsuleTheme = {
    colors: { accent: "mauve", border: "blue", userMessageBg: "base" },
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
    style: (text: string, style: any) => `<${style.bg}>${text}</${style.bg}>`,
  };
  const build = modeCapsule(capsuleTheme, false);
  const plan = modeCapsule(capsuleTheme, true);
  assert.equal(visibleWidth(build.replace(/<[^>]+>/g, "")), visibleWidth(plan.replace(/<[^>]+>/g, "")));
  assert.match(build, /<blue>/);
  assert.match(plan, /<mauve>/);
  assert.match(build, /BUILD/);
  assert.match(plan, /PLAN/);
});

test("footer keeps the subagent color on its text and ends on a neutral background", () => {
  const capsuleTheme = {
    colors: { border: "blue", borderMuted: "surface2", thinkingMedium: "teal", userMessageBg: "base" },
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
    bold: (text: string) => text,
    style: (text: string, style: any) => `<fg=${style.fg};bg=${style.bg};inverse=${style.inverse}>${text}</>`,
  };
  const sections = footerSections(capsuleTheme, false, "researcher");
  assert.match(sections, /<border><\/border>/);
  assert.match(sections, /<fg=base;bg=blue;inverse=undefined> BUILD <\/>/);
  assert.match(sections, /<border><\/border>/);
  assert.match(sections, /<thinkingMedium> researcher <\/thinkingMedium>/);
  assert.match(sections, /<fg=surface2;bg=undefined;inverse=true><\/>/);
  assert.doesNotMatch(sections, /bg=teal/);
  assert.doesNotMatch(sections, /[^]*/);
});

test("footer renders with Pi's real Catppuccin themes", () => {
  const themeDirectory = fileURLToPath(new URL("../themes", import.meta.url));
  for (const name of ["catppuccin-neutral-mocha", "catppuccin-neutral-latte"]) {
    const theme = loadThemeFromPath(join(themeDirectory, `${name}.json`));
    const rendered = footerSections(theme, false, "delegate");
    assert.match(rendered, /\x1b\[7m/, name);
  }
});

test("installed footer renders compact and full layouts with Pi's real theme API", () => {
  const handlers = new Map<string, (...args: any[]) => any>();
  let footerFactory: ((tui: any, theme: any, footerData: any) => any) | undefined;
  const pi = {
    on(name: string, handler: (...args: any[]) => any) { handlers.set(name, handler); },
    registerCommand() {},
    registerToolRenderer() {},
    getThinkingLevel: () => "medium",
    events: {
      emit() {},
      on() { return () => {}; },
    },
  };
  const theme = loadThemeFromPath(fileURLToPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url)));
  const ctx = {
    mode: "tui",
    cwd: "/Users/example/project",
    model: { provider: "openai", id: "gpt-5.6-sol" },
    getContextUsage: () => ({ percent: 42 }),
    ui: {
      theme,
      setFooter(factory: typeof footerFactory) { footerFactory = factory; },
      setHiddenThinkingLabel() {},
    },
  };

  visualPolish(pi);
  handlers.get("session_start")?.({}, ctx);
  assert.ok(footerFactory);
  const footer = footerFactory(
    { requestRender() {} },
    theme,
    {
      getGitBranch: () => "main",
      getExtensionStatuses: () => new Map([["cost", "$1.23"]]),
      onBranchChange: () => () => {},
    },
  );
  assert.doesNotThrow(() => footer.render(80));
  assert.doesNotThrow(() => footer.render(160));
  footer.dispose();
  handlers.get("session_shutdown")?.();
});

test("subagent activity role names receive stable per-role colors", () => {
  const roleTheme = { fg: (token: string, text: string) => `<${token}>${text}</${token}>` };
  const rendered = colorizeSubagentRoles("scout and oracle then worker", roleTheme);
  assert.match(rendered, /<border>scout<\/border>/);
  assert.match(rendered, /<accent>oracle<\/accent>/);
  assert.match(rendered, /<success>worker<\/success>/);
});

test("extension registers supported UI hooks", () => {
  const events: string[] = [];
  const commands: string[] = [];
  const renderers: unknown[] = [];
  const pi = {
    on(name: string) { events.push(name); },
    registerCommand(name: string) { commands.push(name); },
    registerToolRenderer(renderer: unknown) { renderers.push(renderer); },
    events: { on() { return () => {}; } },
  };

  visualPolish(pi);
  assert.deepEqual(commands, ["appearance"]);
  assert.equal(renderers.length, 1);
  assert.deepEqual(events, [
    "session_start",
    "agent_start",
    "message_update",
    "thinking_level_select",
    "agent_settled",
    "session_shutdown",
  ]);
});
