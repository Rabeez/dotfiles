import assert from "node:assert/strict";
import test, { before } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { installMarkdownLineNumbers, installUserMessageFrames, answerSeparators, DiagnosticNotices } from "../lib/visual-polish/transcript.ts";
import { ActivitySummary } from "../lib/visual-polish/activity.ts";
import { contextPressureToken, quotaPressureToken, usagePercentLabel } from "../lib/visual-polish/usage-colors.ts";
import { providerUsageDetailToken, summarizeProviderUsage } from "../lib/visual-polish/provider-usage.ts";

const { initTheme, setThemeInstance, loadThemeFromPath, getMarkdownTheme } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/theme/theme.js")).href);
const { UserMessageComponent } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/components/user-message.js")).href);
const mocha = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
const latte = loadThemeFromPath(new URL("../themes/catppuccin-neutral-latte.json", import.meta.url).pathname, "truecolor");
before(() => { initTheme(undefined, false); setThemeInstance(mocha); });
const plain = (component: any, width = 80) => component.render(width).map(stripTerminalSequences);

test("user prompts have rounded muted frames, no nested frames on redraw or rebuild", () => {
  const original = UserMessageComponent.prototype.render;
  const restore = installUserMessageFrames(UserMessageComponent, () => mocha);
  const prompt = new UserMessageComponent("Please inspect the renderer");
  try {
    for (const width of [80, 80, 20, 4, 80]) {
      const lines = plain(prompt, width);
      if (width >= 10) {
        assert.equal(lines.filter((l: string) => l.includes("╭")).length, 1);
        assert.match(lines[0], /╭ You /);
      }
      assert.ok(prompt.render(width).every((line: string) => visibleWidth(line) <= width));
    }
    prompt.setOutputPad(2);
    assert.equal(plain(prompt).filter((l: string) => l.includes("╭")).length, 1);
    assert.match(prompt.render(80)[0], /\x1b\]133;A/);
    assert.match(prompt.render(80).at(-1)!, /\x1b\]133;[BC]/);
  } finally { restore(); }
  assert.equal(UserMessageComponent.prototype.render, original);
  assert.doesNotMatch(plain(prompt).join("\n"), /╭/);
});

test("install/reload/restore hooks don't stack and keep the most recent owner", () => {
  const original = UserMessageComponent.prototype.render;
  const old = installUserMessageFrames(UserMessageComponent, () => mocha);
  const current = installUserMessageFrames(UserMessageComponent, () => latte);
  old();
  assert.notEqual(UserMessageComponent.prototype.render, original);
  current();
  assert.equal(UserMessageComponent.prototype.render, original);
});

test("plain-text examples aren't numbered; real code is framed and numbered", () => {
  const restore = installMarkdownLineNumbers(() => mocha);
  try {
    const prose = new Markdown("### Clear heading\n\n```text\n▸ Read file\n▸ Search code\n```", 0, 0, getMarkdownTheme());
    const rows = plain(prose);
    assert.match(rows.join("\n"), /Clear heading/);
    assert.doesNotMatch(rows.join("\n"), /###|1 │/);
    assert.match(rows.join("\n"), /╭.*text/);
    const code = new Markdown("```ts\nconst a = 1;\nconst b = 2;\n```", 0, 0, getMarkdownTheme());
    const text = plain(code).join("\n");
    assert.match(text, /╭.*ts/);
    assert.match(text, /1 │ const a/);
    assert.match(text, /2 │ const b/);
    assert.doesNotMatch(text, /```/);
    for (const width of [12, 20, 80]) assert.ok(code.render(width).every((line: string) => visibleWidth(line) <= width));
  } finally { restore(); }
});

test("Mauve is the accent; horizontal rules use a duller surface color in both themes", () => {
  for (const theme of [mocha, latte]) {
    assert.notDeepEqual(theme.colors.accent, theme.colors.mdHr);
    assert.deepEqual(theme.colors.accent, theme.colors.borderAccent);
    assert.deepEqual(theme.colors.mdHr, theme.colors.borderMuted);
  }
});

test("answer rules are display-only, branch-derived, and never prefix tool commentary", () => {
  const separators = answerSeparators();
  const user = { role: "user", content: [{ type: "text", text: "question" }] };
  const tools = { role: "assistant", content: [{ type: "text", text: "Inspecting" }, { type: "toolCall", name: "read" }] };
  const answer = { role: "assistant", content: [{ type: "text", text: "The answer" }] };
  separators.restore([user, tools, answer].map((message) => ({ type: "message", message })));
  assert.equal(separators.transform("Inspecting", { messageType: "assistant" }), "Inspecting");
  assert.equal(separators.transform("The answer", { messageType: "assistant" }), "---\n\nThe answer");
  assert.equal(separators.transform("The answer", { messageType: "user" }), "The answer");
  assert.equal(answer.content[0].text, "The answer");
  separators.restore([{ type: "message", message: user }]);
  assert.equal(separators.transform("The answer", { messageType: "assistant" }), "The answer");
  separators.observe(tools); separators.observe(answer);
  assert.match(separators.transform("The answer", { messageType: "assistant" }), /^---/);
});

test("duplicate notices depend on active-branch snapshots, not renderer invocation order", () => {
  const notices = new DiagnosticNotices();
  const a = { role: "custom", customType: "pi-lsp-diagnostics", timestamp: 1, content: "", details: { path: "a.ts", summary: "cached warning", toolCallId: "one" } };
  const b = { ...a, timestamp: 2, details: { ...a.details, toolCallId: "two" } };
  notices.restore([a, b].map((message) => ({ type: "message", message })));
  assert.equal(notices.isDuplicate(a), false);
  assert.equal(notices.isDuplicate(b), true);
  notices.restore([{ type: "message", message: b }]);
  assert.equal(notices.isDuplicate(b), false);
  const fresh = { ...b, timestamp: 3, details: { ...b.details, summary: "unversioned warning" } };
  notices.observe(fresh);
  assert.equal(notices.isDuplicate(fresh), false, "freshness changes are meaningful");
});

test("activity is ephemeral, counts independent top-level tools, and resets", () => {
  const activity = new ActivitySummary();
  activity.start({ toolCallId: "a", toolName: "read" });
  assert.match(activity.label("Reasoning"), /Exploring/);
  activity.end({ toolCallId: "a", toolName: "read" });
  activity.start({ toolCallId: "b", toolName: "bash" });
  assert.equal(activity.label("Reasoning"), "Running command · 1 read");
  activity.end({ toolCallId: "b", toolName: "bash", isError: true });
  activity.end({ parentToolCallId: "parent", toolCallId: "nested", toolName: "read" });
  assert.equal(activity.label("Reasoning"), "Reasoning · 1 read · 1 command · 1 failed");
  activity.reset(); assert.equal(activity.running, false); assert.equal(activity.label("Reasoning"), "Reasoning");
});

test("context thresholds apply to actual percentages, including decimals and invalid data", () => {
  for (const value of [null, undefined, NaN, Infinity, 0, 59.99]) assert.equal(contextPressureToken(value), "muted");
  for (const value of [60, 70, 74.99]) assert.equal(contextPressureToken(value), "warning");
  for (const value of [75, 90, 100]) assert.equal(contextPressureToken(value), "error");
  assert.equal(usagePercentLabel(59.99, "context"), "59%");
  assert.equal(usagePercentLabel(74.99, "context"), "74%");
  assert.equal(usagePercentLabel(NaN, "context"), "?%");
});

test("sidebar and footer quota thresholds work across remaining, used, counts and currency formats", () => {
  for (const status of ["5h:20% left", "5h:80% used", "budget:$80/$100", "premium:20/100"]) {
    assert.equal(providerUsageDetailToken(status), "error", status);
    assert.equal(summarizeProviderUsage(status, "openai").token, "warning", status);
  }
  for (const value of [null, undefined, NaN, 0, 79.99]) assert.equal(quotaPressureToken(value), "muted");
  assert.equal(quotaPressureToken(80), "warning");
  assert.equal(quotaPressureToken(89.99), "warning");
  assert.equal(quotaPressureToken(90), "error");
  assert.equal(quotaPressureToken(99.99), "error");
  assert.equal(quotaPressureToken(100), "error");
  assert.equal(usagePercentLabel(79.99, "quota"), "79%");
  assert.equal(usagePercentLabel(89.99, "quota"), "89%");
  assert.equal(usagePercentLabel(99.99, "quota"), "100%");
  assert.equal(usagePercentLabel(97.66, "quota"), "98%");
  assert.equal(quotaPressureToken(1, true), "error");
  assert.equal(providerUsageDetailToken("5h:0% left !"), "error");
  assert.equal(providerUsageDetailToken("5h:25% left"), "error");
  assert.equal(providerUsageDetailToken("5h:25.01% left"), "warning");
  assert.equal(providerUsageDetailToken("5h:40% left"), "warning");
  assert.equal(providerUsageDetailToken("5h:40.01% left"), "muted");
  assert.equal(providerUsageDetailToken("5h:69% left"), "muted");
  assert.equal(providerUsageDetailToken("credits:$500.00/$500.00"), "muted");
  assert.equal(summarizeProviderUsage("5h:10% left", "openai").token, "error");
  assert.equal(providerUsageDetailToken("usage unavailable"), "muted");
});


test("blank user inputs don't grow empty decorative frames", () => {
  const restore = installUserMessageFrames(UserMessageComponent, () => mocha);
  try { assert.doesNotMatch(plain(new UserMessageComponent("")).join("\n"), /╭|You/); }
  finally { restore(); }
});

test("machine-generated subagent notices collapse but real user text stays framed", () => {
  const restore = installUserMessageFrames(UserMessageComponent, () => mocha);
  const text = '<pi_subagents_notice type="subagent-notify" origin="automated message from the pi-subagents extension, not typed by the user">\nBackground task failed: **reviewer**\nLong underlying failure details\n</pi_subagents_notice>';
  try {
    const notice = new UserMessageComponent(text);
    assert.equal(plain(notice).length, 1);
    assert.match(plain(notice)[0], /reviewer.*failed/);
    assert.doesNotMatch(plain(notice)[0], /Long underlying/);
    notice.handleMouse({ type: "click", button: "left", x: 5, y: 0, screenX: 5, screenY: 0, width: 80, height: 1 });
    assert.match(plain(notice).join("\n"), /Long underlying failure details/);
    assert.equal(notice.text, text);
    const user = new UserMessageComponent("Background task failed: **reviewer**");
    assert.match(plain(user)[0], /You/);
  } finally { restore(); }
});
