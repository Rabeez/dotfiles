import assert from "node:assert/strict";
import test from "node:test";

import {
  expectedMacTerminalApps,
  focusState,
  isHerdrPaneFocused,
  isTmuxPaneFocused,
  normalizeMacAppName,
  persistentAlertArgs,
  registerNotifications,
} from "../extensions/notifications.ts";

test("blocking notifications use sticky alerter arguments without a timeout", () => {
  const args = persistentAlertArgs("Pi (project)", "Session has a question", "Glass");
  assert.deepEqual(args, [
    "--title", "Pi (project)",
    "--message", "Session has a question",
    "--close-label", "Dismiss",
    "--sender", "com.apple.Terminal",
    "--sound", "Glass",
  ]);
  assert.equal(args.includes("--timeout"), false);
});

test("macOS terminal focus detection is app and tmux-pane aware", () => {
  assert.equal(normalizeMacAppName("Ghostty.app"), "ghostty");
  assert.deepEqual([...expectedMacTerminalApps({ TERM_PROGRAM: "Apple_Terminal" })], ["terminal"]);
  assert.equal(isTmuxPaneFocused("%7", "1 1 1"), true);
  assert.equal(isTmuxPaneFocused("%7", "1 1 0"), false);
  assert.equal(focusState("Ghostty", { TERM_PROGRAM: "ghostty" }), true);
  assert.equal(focusState("Safari", { TERM_PROGRAM: "ghostty" }), false);
  assert.equal(focusState("Ghostty", { TERM_PROGRAM: "ghostty", TMUX: "/tmp/tmux", TMUX_PANE: "%7" }, "1 1 0"), false);
  assert.equal(focusState("Ghostty", { TERM_PROGRAM: "ghostty", TMUX: "/tmp/tmux", TMUX_PANE: "%7" }, "1 1 1"), true);
});

const herdrEnv = {
  TERM_PROGRAM: "ghostty",
  HERDR_ENV: "1",
  HERDR_SOCKET_PATH: "/tmp/herdr.sock",
  HERDR_WORKSPACE_ID: "w2",
  HERDR_TAB_ID: "w2:t3",
  HERDR_PANE_ID: "w2:p4",
};

function herdrSnapshot(workspaceId = "w2", tabId = "w2:t3", paneId = "w2:p4"): string {
  return JSON.stringify({
    id: "cli:api:snapshot",
    result: {
      snapshot: {
        focused_workspace_id: workspaceId,
        focused_tab_id: tabId,
        focused_pane_id: paneId,
      },
      type: "session_snapshot",
    },
  });
}

test("Herdr focus detection requires the originating workspace, tab, and pane to be active", () => {
  const active = herdrSnapshot();
  assert.equal(isHerdrPaneFocused(herdrEnv, active), true);
  assert.equal(focusState("Ghostty", herdrEnv, undefined, active), true);
  assert.equal(isHerdrPaneFocused(herdrEnv, herdrSnapshot("w1")), false);
  assert.equal(isHerdrPaneFocused(herdrEnv, herdrSnapshot("w2", "w2:t1")), false);
  assert.equal(isHerdrPaneFocused(herdrEnv, herdrSnapshot("w2", "w2:t3", "w2:p1")), false);
});

test("Herdr focus detection fails open when the probe fails or context is absent", () => {
  assert.equal(isHerdrPaneFocused(herdrEnv, undefined), false);
  assert.equal(isHerdrPaneFocused(herdrEnv, "not json"), false);
  assert.equal(isHerdrPaneFocused(herdrEnv, JSON.stringify({ error: { code: "server_not_running" } })), false);
  assert.equal(isHerdrPaneFocused({ ...herdrEnv, HERDR_SOCKET_PATH: undefined }, herdrSnapshot()), false);
  assert.equal(isHerdrPaneFocused({ TERM_PROGRAM: "ghostty" }, herdrSnapshot()), false);
});

test("completion, errors, and active prompts map to notifications", async () => {
  const events = new Map<string, any>();
  const commands = new Map<string, any>();
  const bus = new Map<string, any>();
  const sent: Array<{ event: string; title: string; message: string }> = [];
  const emitted: Array<{ name: string; data: any }> = [];
  const pi = {
    events: {
      on(name: string, handler: any) { bus.set(name, handler); },
      emit(name: string, data: any) { emitted.push({ name, data }); },
    },
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand(name: string, options: any) { commands.set(name, options); },
  };
  registerNotifications(pi, {
    isFocused: () => false,
    send(event, title, message) { sent.push({ event, title, message }); },
  });
  const ctx = { mode: "tui", cwd: "/tmp/project", ui: { notify() {} } };

  events.get("before_agent_start")();
  events.get("ui_prompt_start")({ kind: "input", title: "Answer a question" }, ctx);
  events.get("ui_prompt_end")({}, ctx);
  events.get("agent_before_settle")({ outcome: "completed" });
  events.get("agent_settled")({}, ctx);
  events.get("before_agent_start")();
  bus.get("local-plan/ready/v1")({ ctx });
  events.get("agent_before_settle")({ outcome: "completed" });
  events.get("agent_settled")({}, ctx);
  events.get("before_agent_start")();
  events.get("ui_prompt_start")({ kind: "confirm", title: "Run command?" }, ctx);
  events.get("ui_prompt_end")({}, ctx);
  events.get("agent_before_settle")({ outcome: "error" });
  events.get("agent_settled")({}, ctx);
  events.get("before_agent_start")();
  events.get("agent_before_settle")({ outcome: "aborted" });
  events.get("agent_settled")({}, ctx);

  assert.deepEqual(sent.map(({ event }) => event), ["question", "complete", "plan_exit", "permission", "error"]);
  assert.equal(sent[0].title, "Pi (project)");
  assert.deepEqual(emitted.filter(({ name }) => name === "herdr:blocked").map(({ data }) => data.active), [true, false, true, false]);
  assert.equal(commands.has("notify"), true);
});

test("idle editor prompts notify, idle custom overlays stay quiet, and distinct prompts are not deduplicated", () => {
  const events = new Map<string, any>();
  const sent: string[] = [];
  const pi = {
    events: { on() {}, emit() {} },
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand() {},
  };
  registerNotifications(pi, {
    isFocused: () => false,
    send(event) { sent.push(event); },
  });
  const ctx = { mode: "tui", cwd: "/tmp/project" };

  events.get("ui_prompt_start")({ kind: "editor", title: "Edit handoff prompt" }, ctx);
  events.get("ui_prompt_start")({ kind: "custom", title: "Command palette" }, ctx);
  events.get("ui_prompt_start")({ kind: "input", title: "First question" }, ctx);
  events.get("ui_prompt_start")({ kind: "input", title: "Second question" }, ctx);
  assert.deepEqual(sent, ["question", "question", "question"]);
});

test("focused sessions stay quiet while manual tests always fire", async () => {
  const events = new Map<string, any>();
  const commands = new Map<string, any>();
  const sent: string[] = [];
  const pi = {
    events: { on() {} },
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand(name: string, options: any) { commands.set(name, options); },
  };
  registerNotifications(pi, {
    isFocused: () => true,
    send(event) { sent.push(event); },
  });
  const notices: string[] = [];
  const ctx = { mode: "tui", cwd: "/tmp/project", ui: { notify(message: string) { notices.push(message); } } };

  events.get("before_agent_start")();
  events.get("agent_before_settle")({ outcome: "completed" });
  events.get("agent_settled")({}, ctx);
  assert.deepEqual(sent, []);

  await commands.get("notify").handler("test", ctx);
  assert.deepEqual(sent, ["complete"]);
  assert.match(notices.at(-1) || "", /sent/);
});

test("Rex owns notifications without duplicate desktop alerts or app-only focus checks", async () => {
  const events = new Map<string, any>();
  const commands = new Map<string, any>();
  let nativeTests = 0;
  const notices: string[] = [];
  registerNotifications({
    on(name: string, handler: any) { events.set(name, handler); },
    events: { on() {}, emit() {} },
    registerCommand(name: string, options: any) { commands.set(name, options); },
  }, {
    managedByRex: () => true,
    isFocused() { throw new Error("Rex, not the extension, must decide pane focus"); },
    send() { throw new Error("Duplicate desktop notification"); },
    testRex() { nativeTests++; },
  });
  const ctx = { mode: "tui", cwd: "/project", ui: { notify(message: string) { notices.push(message); } } };
  events.get("before_agent_start")();
  events.get("ui_prompt_start")({ kind: "confirm", title: "Approve?" }, ctx);
  events.get("agent_before_settle")({ outcome: "completed" });
  events.get("agent_settled")({}, ctx);
  await commands.get("notify").handler("test", ctx);
  await commands.get("notify").handler("off", ctx);
  assert.equal(nativeTests, 1);
  assert.match(notices.at(-1)!, /managed by Rex/);
});
