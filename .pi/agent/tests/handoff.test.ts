import assert from "node:assert/strict";
import test from "node:test";

import handoffExtension, {
  buildHandoffRequest,
  completeHandoff,
  getHandoffMessages,
} from "../extensions/handoff.ts";

const message = (id: string, role: string, text: string) => ({
  id,
  type: "message",
  message: { role, content: [{ type: "text", text }], timestamp: 1 },
});

test("handoff uses Pi's canonical compaction-aware session context", () => {
  const projected = [
    { role: "compactionSummary", summary: "Current summary", timestamp: 2 },
    message("new", "user", "Latest request").message,
  ];
  assert.equal(getHandoffMessages({ buildSessionContext: () => ({ messages: projected }) }), projected);
});

test("handoff completion is isolated and includes the goal and conversation", async () => {
  let request: any;
  let options: any;
  const messages = [message("one", "user", "Existing context").message];
  const ctx = {
    model: { id: "test-model" },
    modelRegistry: {
      async complete(_model: any, value: any, completionOptions: any) {
        request = value;
        options = completionOptions;
        return { stopReason: "stop", content: [{ type: "text", text: " Focused prompt " }] };
      },
    },
  };

  assert.equal(await completeHandoff(ctx, messages, "Implement the next phase"), "Focused prompt");
  assert.match(request.systemPrompt, /self-contained/);
  assert.match(request.messages[0].content[0].text, /Existing context/);
  assert.match(request.messages[0].content[0].text, /Implement the next phase/);
  assert.equal(options.cacheRetention, "none");
  assert.match(options.sessionId, /^[0-9a-f-]{36}$/i);
});

test("request construction does not mutate the selected messages", () => {
  const messages = [message("one", "user", "Context").message];
  const before = structuredClone(messages);
  buildHandoffRequest(messages, "Goal");
  assert.deepEqual(messages, before);
});

test("empty handoff prompts for a goal and creates a parent-linked replacement session", async () => {
  const commands = new Map<string, any>();
  const notices: string[] = [];
  const drafts: string[] = [];
  let newSessionOptions: any;
  const pi = {
    registerCommand(name: string, options: any) { commands.set(name, options); },
  };
  handoffExtension(pi);

  await commands.get("handoff").handler("", {
    mode: "tui",
    model: { id: "test-model" },
    sessionManager: {
      buildSessionContext: () => ({ messages: [message("one", "user", "Current work").message] }),
      getSessionFile: () => "/tmp/parent.jsonl",
    },
    ui: {
      input: async () => "Finish the implementation",
      custom: async () => "Generated prompt",
      editor: async (_title: string, draft: string) => `${draft} edited`,
      notify(messageText: string) { notices.push(messageText); },
    },
    async newSession(options: any) {
      newSessionOptions = options;
      await options.withSession({
        ui: {
          setEditorText(value: string) { drafts.push(value); },
          notify(messageText: string) { notices.push(messageText); },
        },
      });
      return { cancelled: false };
    },
  });

  assert.equal(newSessionOptions.parentSession, "/tmp/parent.jsonl");
  assert.deepEqual(drafts, ["Generated prompt edited"]);
  assert.match(notices.at(-1) ?? "", /Handoff ready/);
});
