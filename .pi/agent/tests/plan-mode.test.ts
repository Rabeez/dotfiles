import assert from "node:assert/strict";
import test from "node:test";

import planMode, {
  isReadOnlyShellCommand,
  isReadOnlyTool,
  planModeToolNames,
} from "../extensions/plan-mode.ts";

test("read-only shell validation accepts inspection and rejects mutation", () => {
  assert.equal(isReadOnlyShellCommand("git diff --stat | head -20"), true);
  assert.equal(isReadOnlyShellCommand("rg -n plan src | sort"), true);
  assert.equal(isReadOnlyShellCommand("find . -name '*.ts'"), true);
  assert.equal(isReadOnlyShellCommand("find . -delete"), false);
  assert.equal(isReadOnlyShellCommand("git status && git reset --hard"), false);
  assert.equal(isReadOnlyShellCommand("cat file > copy"), false);
  assert.equal(isReadOnlyShellCommand("python -c 'open(\"x\", \"w\")'"), false);
});

test("plan tool selection keeps known and annotated read-only tools", () => {
  const tools = [
    { name: "read" },
    { name: "bash" },
    { name: "edit" },
    { name: "write" },
    { name: "question" },
    { name: "mcp__search", annotations: { readOnlyHint: true } },
    { name: "mcp__update", annotations: { destructiveHint: true } },
  ];
  assert.equal(isReadOnlyTool(tools[5]), true);
  assert.equal(isReadOnlyTool(tools[6]), false);
  assert.deepEqual(
    planModeToolNames(tools.map((tool) => tool.name), tools),
    ["read", "bash", "question", "mcp__search"],
  );
});

test("plan mode toggles tools, guards calls, and restores the exact loadout", async () => {
  const commands = new Map<string, any>();
  const events = new Map<string, any>();
  const shortcuts = new Map<string, any>();
  const entries: any[] = [];
  const notifications: Array<{ message: string; level: string }> = [];
  const busEvents: Array<{ name: string; data: any }> = [];
  const busHandlers = new Map<string, (event: any) => void>();
  const originalTools = ["read", "bash", "edit", "write", "question", "mcp__search"];
  let activeTools = [...originalTools];
  const allTools = [
    { name: "read" },
    { name: "bash" },
    { name: "edit" },
    { name: "write" },
    { name: "question" },
    { name: "mcp__search", annotations: { readOnlyHint: true } },
  ];
  const pi = {
    appendEntry(customType: string, data: unknown) { entries.push({ type: "custom", customType, data }); },
    events: {
      emit(name: string, data: any) {
        busEvents.push({ name, data });
        busHandlers.get(name)?.(data);
      },
      on(name: string, handler: (event: any) => void) { busHandlers.set(name, handler); },
    },
    getActiveTools() { return [...activeTools]; },
    getAllTools() { return allTools; },
    getFlag() { return false; },
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand(name: string, options: any) { commands.set(name, options); },
    registerFlag() {},
    registerShortcut(name: string, options: any) { shortcuts.set(name, options); },
    setActiveTools(names: string[]) { activeTools = [...names]; },
  };
  const ctx = {
    sessionManager: { getEntries: () => entries },
    ui: {
      notify(message: string, level: string) { notifications.push({ message, level }); },
      theme: {
        bold: (text: string) => text,
        fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
      },
    },
  };

  planMode(pi);
  await events.get("session_start")({}, ctx);
  await commands.get("plan").handler("on", ctx);
  assert.deepEqual(activeTools, ["read", "bash", "question", "mcp__search"]);
  assert.equal(shortcuts.has("ctrl+shift+p"), true);
  assert.equal(busEvents.at(-1)?.name, "local-plan/mode/v1");
  assert.equal(busEvents.at(-1)?.data.enabled, true);
  assert.deepEqual(notifications.at(-1), {
    message: "<accent>Plan mode enabled: read-only tools only</accent>",
    level: "info",
  });

  assert.equal(await events.get("tool_call")({ toolName: "bash", input: { command: "rg plan src" } }), undefined);
  assert.match((await events.get("tool_call")({ toolName: "bash", input: { command: "rm file" } })).reason, /blocked/i);
  assert.match((await events.get("tool_call")({ toolName: "edit", input: {} })).reason, /blocked/i);
  assert.match((await events.get("before_agent_start")()).message.content, /read-only exploration/i);
  events.get("agent_before_settle")({ outcome: "completed" }, ctx);
  assert.equal(busEvents.at(-1)?.name, "local-plan/ready/v1");

  await commands.get("plan").handler("off", ctx);
  assert.deepEqual(activeTools, originalTools);
  assert.equal(busEvents.at(-1)?.data.enabled, false);
  assert.deepEqual(notifications.at(-1), {
    message: "<border>Build mode enabled: full tool access restored</border>",
    level: "info",
  });

  busHandlers.get("local-plan/toggle/v1")?.({ ctx });
  assert.deepEqual(activeTools, ["read", "bash", "question", "mcp__search"]);
  assert.equal(busEvents.at(-1)?.data.enabled, true);
  assert.deepEqual(notifications.at(-1), {
    message: "<accent>Plan mode enabled: read-only tools only</accent>",
    level: "info",
  });
});

test("switching to a build session clears plan mode from the previous session", async () => {
  const events = new Map<string, any>();
  const modeEvents: boolean[] = [];
  const entries: any[] = [{ type: "custom", customType: "simple-plan-mode", data: { enabled: true } }];
  const pi = {
    appendEntry() {},
    events: {
      emit(name: string, data: any) { if (name === "local-plan/mode/v1") modeEvents.push(data.enabled); },
      on() {},
    },
    getActiveTools: () => ["read", "edit"],
    getAllTools: () => [{ name: "read" }, { name: "edit" }],
    getFlag: () => false,
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand() {},
    registerFlag() {},
    registerShortcut() {},
    setActiveTools() {},
  };
  const ctx = { sessionManager: { getBranch: () => entries, getEntries: () => entries }, ui: {} };
  planMode(pi);
  await events.get("session_start")({}, ctx);
  entries.length = 0;
  await events.get("session_start")({}, ctx);
  assert.deepEqual(modeEvents, [true, false]);
});

test("plan mode restores only from the active branch", async () => {
  const events = new Map<string, any>();
  const modes: boolean[] = [];
  const pi = {
    appendEntry() {},
    events: { emit(name: string, data: any) { if (name === "local-plan/mode/v1") modes.push(data.enabled); }, on() {} },
    getActiveTools: () => ["read", "edit"],
    getAllTools: () => [{ name: "read" }, { name: "edit" }],
    getFlag: () => false,
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand() {}, registerFlag() {}, registerShortcut() {}, setActiveTools() {},
  };
  planMode(pi);
  await events.get("session_start")({}, {
    sessionManager: {
      getBranch: () => [],
      getEntries: () => [{ type: "custom", customType: "simple-plan-mode", data: { enabled: true } }],
    },
    ui: {},
  });
  assert.deepEqual(modes, [false]);
});
