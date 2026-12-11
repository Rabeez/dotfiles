import assert from "node:assert/strict";
import test from "node:test";

import contextPruning, { pruneContext } from "../extensions/context-pruning.ts";

function toolResult(id: string, toolName: string, size: number, isError = false): any {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName,
    content: [{ type: "text", text: "x".repeat(size) }],
    isError,
  };
}

test("prunes stale MCP output while preserving recent turns", () => {
  const stale = toolResult("old", "codemode", 40_000);
  const recent = toolResult("new", "codemode", 40_000);
  const messages = [
    { role: "user", content: "old task" },
    { role: "assistant", content: [{ type: "toolCall", id: "old", arguments: { query: "large query" } }] },
    stale,
    { role: "user", content: "follow-up" },
    { role: "assistant", content: [] },
    { role: "user", content: "current" },
    recent,
  ];

  const result = pruneContext(messages);
  assert.equal(result.stats.messagesPruned, 1);
  assert.match(result.messages[2].content[0].text, /codemode.*large query/);
  assert.equal(result.messages[6], recent);
  assert.equal(messages[2], stale);
});

test("preserves errors and state-bearing tools", () => {
  const messages = [
    { role: "user", content: "old" },
    toolResult("error", "bash", 40_000, true),
    toolResult("state", "subagent", 40_000),
    { role: "user", content: "one" },
    { role: "user", content: "two" },
  ];

  const result = pruneContext(messages);
  assert.equal(result.stats.messagesPruned, 0);
  assert.equal(result.messages, messages);
});

test("does not cross an existing compaction boundary", () => {
  const messages = [
    { role: "user", content: "old" },
    toolResult("old", "read", 40_000),
    { role: "compactionSummary", summary: "checkpoint" },
    { role: "user", content: "one" },
    { role: "user", content: "two" },
  ];

  assert.equal(pruneContext(messages).stats.messagesPruned, 0);
});

test("extension returns pruned context without changing session messages", async () => {
  const events = new Map<string, any>();
  const statuses: string[] = [];
  let performance: any;
  const pi = { on(name: string, handler: any) { events.set(name, handler); }, events: { emit(_name: string, data: any) { performance = data; } } };
  contextPruning(pi);

  await events.get("session_start")({}, { settings: {}, ui: { setStatus() {} } });
  const messages = [
    { role: "user", content: "old" },
    toolResult("old", "read", 40_000),
    { role: "user", content: "one" },
    { role: "user", content: "two" },
  ];
  const result = await events.get("context")({ messages }, {
    ui: { setStatus(_key: string, value: string) { statuses.push(value); } },
  });

  assert.notEqual(result.messages, messages);
  assert.equal(messages[1].content[0].text.length, 40_000);
  assert.deepEqual(statuses, []);
  assert.deepEqual(performance.statuses, ["pruned ~10K"]);
  assert.equal(performance.messagesPruned, 1);
});
