import assert from "node:assert/strict";
import test from "node:test";

import sessionName, {
  fallbackSessionTitle,
  normalizeSessionTitle,
} from "../extensions/session-name.ts";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("title normalization strips model formatting and has a deterministic fallback", () => {
  assert.equal(normalizeSessionTitle('  "Build responsive sidebar scrolling."  '), "Build responsive sidebar scrolling");
  assert.equal(fallbackSessionTitle("one two three four five six seven eight nine ten"), "one two three four five six seven eight");
});

test("first prompt starts background naming without delaying the main turn", async () => {
  const events = new Map<string, any>();
  const commands = new Map<string, any>();
  const names: string[] = [];
  const completion = deferred<any>();
  let currentName: string | undefined;
  const pi = {
    getSessionName: () => currentName,
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand(name: string, options: any) { commands.set(name, options); },
    setSessionName(name: string) { currentName = name; names.push(name); },
  };
  const ctx = {
    model: { id: "test-model" },
    modelRegistry: { complete: () => completion.promise },
  };

  sessionName(pi);
  events.get("session_start")();
  const result = events.get("before_agent_start")({ prompt: "Make the sidebar independently scrollable" }, ctx);
  assert.equal(result, undefined);
  assert.deepEqual(names, []);

  completion.resolve({ stopReason: "stop", content: [{ type: "text", text: "Scrollable Sidebar Layout" }] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(names, ["Scrollable Sidebar Layout"]);
  assert.equal(commands.has("rename"), true);
});

test("resumed and manually named sessions are not overwritten", () => {
  const events = new Map<string, any>();
  let completions = 0;
  let currentName: string | undefined = "Pinned title";
  const pi = {
    getSessionName: () => currentName,
    on(name: string, handler: any) { events.set(name, handler); },
    registerCommand() {},
    setSessionName(name: string) { currentName = name; },
  };
  sessionName(pi);
  events.get("session_start")();
  events.get("before_agent_start")({ prompt: "Do not rename this" }, {
    model: { id: "test-model" },
    modelRegistry: { complete() { completions += 1; } },
  });
  assert.equal(completions, 0);
});
