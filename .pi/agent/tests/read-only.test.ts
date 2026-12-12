import assert from "node:assert/strict";
import test from "node:test";
import readOnly, { isReadOnlyShellCommand } from "../extensions/read-only.ts";
import { EVENTS } from "../lib/contracts/events.ts";

const commandCases = {
  allowed: ["ls -la", "cat 'some file.txt'", 'grep -n "some text" file | head -n 20', "pwd", "cat -- ./-file"],
  blocked: ["", "ls || ls", "ls & touch test", "cat file > out", "cat $(ls)", "cat `ls`", "ls\ntouch out", "find . -delete", "node script.js", "python script.py", "git branch new", "rg --pre ./script .", "sort -oout file", "grep -e -- --exclude=other", "ls'foo'", "ls 'open", "ls (foo)", "ls *", "ls; ls", "./ls"],
};

test("shell gate allows literal inspection and rejects mutation, execution and shell expansions", () => {
  for (const command of commandCases.allowed) assert.equal(isReadOnlyShellCommand(command), true, command);
  for (const command of commandCases.blocked) assert.equal(isReadOnlyShellCommand(command), false, command);
});

test("toggle gates tools immediately; lifting the gate while busy needs confirmation", async () => {
  const hooks = new Map<string, Function>();
  const listeners = new Map<string, Function>();
  const entries: object[] = [{ type: "custom", customType: "simple-plan-mode", data: { enabled: true } }];
  const icons: (string | undefined)[] = [];
  let idle = true;
  let allow = false;
  const ctx = {
    isIdle: () => idle,
    ui: {
      async select(title: string, options: string[]) {
        assert.match(title, /may make changes/);
        return options[allow ? 1 : 0];
      },
      notify() {},
      theme: { fg: (_token: string, text: string) => text },
      setStatus: (_id: string, icon?: string) => icons.push(icon),
    },
    sessionManager: { getEntries: () => entries },
  };
  const pi = {
    on: (name: string, fn: Function) => hooks.set(name, fn),
    events: { on: (name: string, fn: Function) => listeners.set(name, fn), emit() {} },
    appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data }),
    getAllTools: () => [
      { name: "codemode", sourceInfo: { path: "builtin:codemode" } },
      { name: "mcp__docs__read", annotations: { readOnlyHint: true } },
      { name: "mcp__docs__delete", annotations: { readOnlyHint: true, destructiveHint: true } },
    ],
  };
  readOnly(pi as any);
  const start = () => hooks.get("session_start")!({}, ctx);
  const toggle = () => listeners.get(EVENTS.readOnlyToggle)!({ ctx });
  const tool = (toolName: string, command?: string, parentToolCallId?: string) => hooks.get("tool_call")!({ toolName, input: { command }, parentToolCallId });
  start();
  assert.equal(icons.at(-1), undefined);
  assert.equal(tool("write"), undefined);
  idle = false;
  await toggle();
  assert.equal(icons.at(-1), "󰷪 ");
  await toggle();
  assert.equal(tool("write")?.block, true);
  allow = true;
  await toggle();
  assert.equal(tool("write"), undefined);
  idle = true;
  await toggle();
  for (const name of ["write", "edit", "apply_patch", "subagent", "mcp__docs__delete", "mcp__docs__unknown"]) {
    assert.equal(tool(name, undefined, "parent")?.block, true, name);
  }
  for (const name of ["ls", "read", "web_search", "fetch_content", "codemode", "mcp__docs__read"]) assert.equal(tool(name), undefined, name);
  assert.equal(tool("bash", "cat README.md"), undefined);
  assert.equal(tool("bash", "cat README.md > copy")?.block, true);
  const sections: Record<string, string> = {};
  hooks.get("before_agent_start")!({ systemPromptOptions: { sections } });
  assert.match(sections.local_read_only!, /Read-only mode is on/);
  readOnly(pi as any);
  start();
  assert.equal(tool("write")?.block, true);
  await toggle();
  assert.equal(tool("write"), undefined);
  await toggle();
  entries.length = 0;
  start();
  assert.equal(tool("write"), undefined);
});
