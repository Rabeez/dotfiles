import assert from "node:assert/strict";
import { before, test } from "node:test";
import { CustomMessageComponent, initTheme, type MessageRenderOptions } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { createSubagentEntryRenderer, createSubagentNoticeRenderer, registerSubagentNotices } from "../lib/visual-polish/subagent-notices.ts";

before(() => initTheme(undefined, false));

const status = 'subagent({ action: "status", id: "run_123", options: { view: "transcript", index: 0 } })';
const content = [
  "Subagent needs attention: delegate",
  "Run: run_123 step 1",
  "Signal: delegate has had tool 'bash' open for 240s",
  "Facts: 75 turns | 95227 tokens | 109 tools | tool bash 240s",
  "Hint: Inspect the running command first.",
  "Recovery: A steer does not cancel an in-flight call.",
  `Transcript: ${status}`,
].join("\n");
const attention = { role: "custom" as const, customType: "subagent_control_notice", content, display: true, timestamp: 0 };
const plain = (lines: readonly string[]) => lines.map(stripTerminalSequences).join("\n");

test("replaces the expanded attention box with a compact row and preserves recovery details", () => {
  const view = new CustomMessageComponent(attention, createSubagentNoticeRenderer());
  for (const width of [30, 52, 120]) {
    const collapsed = view.render(width);
    assert.equal(collapsed.filter((line) => line.trim()).length, 1);
    assert.match(plain(collapsed), /Subagent · delegate/);
    assert.doesNotMatch(plain(collapsed), /Recovery:/);
    assert.ok(collapsed.every((line) => visibleWidth(line) <= width));
    view.setExpanded(true);
    const expanded = view.render(width);
    assert.match(plain(expanded), /╭.*Subagent/);
    assert.match(plain(expanded), /Recovery:/);
    assert.ok(expanded.every((line) => visibleWidth(line) <= width));
    if (width === 120) assert.ok(plain(expanded).includes(status));
    view.setExpanded(false);
  }
});

test("local click expands one notice and the global toggle takes it back over", () => {
  const render = createSubagentNoticeRenderer();
  const theme = { fg: (_token: string, s: string) => s, bold: (s: string) => s } as Parameters<typeof render>[2];
  const opts = { expanded: false, outputPad: 2 } as MessageRenderOptions;
  const card = render(attention, opts, theme) as NonNullable<ReturnType<typeof render>>;
  card.render(90);
  assert.ok(card.handleMouse?.({ type: "click", button: "left", x: 2, y: 0, screenX: 2, screenY: 0,
    width: 90, height: 1, shift: false, alt: false, ctrl: false }));
  assert.match(plain(render(attention, opts, theme)!.render(90)), /Recovery:/);
  assert.doesNotMatch(plain(render({ ...attention }, opts, theme)!.render(90)), /Recovery:/);
  render(attention, { ...opts, expanded: true }, theme);
  assert.doesNotMatch(plain(render(attention, opts, theme)!.render(90)), /Recovery:/);
});

test("styles workflow notices without taking over the interactive slash inspector", () => {
  const registeredTypes = new Set<string>();
  registerSubagentNotices({ registerMessageRenderer: (type) => { registeredTypes.add(type); } });
  const child = {
    ...attention,
    customType: "subagent-incremental-child-notify",
    content: [{ type: "text" as const, text: "Workflow child completed: **lane-2**\n\nSummary from the child." }],
  };
  assert.ok(registeredTypes.has(child.customType));
  const view = new CustomMessageComponent(child, createSubagentNoticeRenderer());
  assert.match(plain(view.render(90)), /Subagent · Workflow child completed: lane-2/);
  view.setExpanded(true);
  assert.match(plain(view.render(90)), /Summary from the child/);
  for (const type of ["subagent-slash-result", "unrelated"]) {
    assert.equal(registeredTypes.has(type), false);
  }
});

test("watchdog notices and saved replies use tool cards with readable structured details", () => {
  const messages = new Set<string>();
  const entries = new Set<string>();
  registerSubagentNotices({ registerMessageRenderer: (type) => { messages.add(type); }, registerEntryRenderer: (type) => { entries.add(type); } });
  for (const type of ["subagent_watchdog_warning", "subagent_watchdog_clarification", "subagents-admin"]) assert.ok(messages.has(type));
  assert.deepEqual([...entries], ["subagent_watchdog_warning", "subagent_supervisor_reply"]);
  const warning = { ...attention, customType: "subagent_watchdog_warning", content: "<model_only/>", details: {
    severity: "concern", agent: "delegate", summary: "Check the build", evidence: "Build stopped at step 3", recommendedAction: "Inspect the command", runId: "run_123", importance: "high", state: "stale",
  } };
  const view = new CustomMessageComponent(warning, createSubagentNoticeRenderer());
  assert.match(plain(view.render(100)), /Subagent · Watchdog concern · delegate · Check the build/);
  for (const width of [32, 100]) {
    view.setExpanded(true);
    const lines = view.render(width);
    assert.match(plain(lines), /Evidence: Build stopped/);
    assert.match(plain(lines), /Recommended action:/);
    assert.doesNotMatch(plain(lines), /model_only/);
    assert.ok(lines.every((line) => visibleWidth(line) <= width));
  }
  const render = createSubagentEntryRenderer();
  const theme = { fg: (_token: string, s: string) => s, bold: (s: string) => s } as Parameters<typeof render>[2];
  const opts: Parameters<typeof render>[1] = { expanded: true, keyText: () => "", keyHint: () => "" };
  const entry = { customType: "subagent_supervisor_reply", data: { agent: "delegate", message: "Keep the read-only scope", requestId: "req_1" } } as Parameters<typeof render>[0];
  assert.match(plain(render(entry, opts, theme)!.render(80)), /Reply: Keep the read-only scope/);
  assert.match(plain(render({ ...entry, customType: warning.customType, data: warning.details }, opts, theme)!.render(80)), /Evidence: Build stopped/);
});
