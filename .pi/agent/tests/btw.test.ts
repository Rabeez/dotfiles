import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";

import { initTheme } from "@earendil-works/pi-coding-agent";
import btwExtension, {
  buildBtwContext,
  completeBtw,
  renderBtwEntry,
} from "../extensions/btw.ts";
import { installMarkdownLineNumbers } from "../extensions/visual-polish.ts";

const theme = {
  bg: (_token: string, text: string) => text,
  bold: (text: string) => text,
  fg: (_token: string, text: string) => text,
};

test("side completion uses current context, no tools, and an isolated request", async () => {
  let request: any;
  let options: any;
  const ctx = {
    model: { id: "test-model" },
    getSystemPrompt: () => "Main system prompt",
    sessionManager: {
      buildSessionContext: () => ({
        messages: [{ role: "user", content: [{ type: "text", text: "Main question" }], timestamp: 1 }],
      }),
    },
    modelRegistry: {
      async complete(_model: any, value: any, completionOptions: any) {
        request = value;
        options = completionOptions;
        return { stopReason: "stop", content: [{ type: "text", text: " Side answer " }] };
      },
    },
  };

  assert.equal(await completeBtw(ctx, "Side question"), "Side answer");
  assert.match(request.systemPrompt, /side question/i);
  assert.equal(request.tools, undefined);
  assert.equal(request.messages.at(-1).content[0].text, "Side question");
  assert.equal(request.messages[0].content[0].text, "Main question");
  assert.equal(options.cacheRetention, "none");
  assert.match(options.sessionId, /^[0-9a-f-]{36}$/i);
});

test("context construction does not mutate the session context", () => {
  const messages = [{ role: "user", content: [{ type: "text", text: "Main" }], timestamp: 1 }];
  const ctx = {
    getSystemPrompt: () => "System",
    sessionManager: { buildSessionContext: () => ({ messages }) },
  };
  const request = buildBtwContext(ctx, "Aside");
  assert.equal(messages.length, 1);
  assert.equal(request.messages.length, 2);
});

test("side question during a main response appends only a non-context entry", async () => {
  const commands = new Map<string, any>();
  const entries: any[] = [];
  let renderer: any;
  const pi = {
    appendEntry(customType: string, data: any) { entries.push({ customType, data }); },
    registerCommand(name: string, options: any) { commands.set(name, options); },
    registerEntryRenderer(_type: string, value: any) { renderer = value; },
    sendMessage() { assert.fail("btw entries must not participate in model context"); },
  };
  btwExtension(pi);

  await commands.get("btw").handler("Why?", {
    mode: "tui",
    model: { id: "test-model" },
    isIdle: () => false,
    ui: {
      custom: async () => "Because.",
      notify() {},
    },
  });

  assert.equal(typeof renderer, "function");
  assert.deepEqual(entries.map((entry) => ({
    customType: entry.customType,
    question: entry.data.question,
    answer: entry.data.answer,
  })), [{ customType: "btw-side-question", question: "Why?", answer: "Because." }]);
});

test("palette event opens the side-question flow directly", async () => {
  const events = new Map<string, any>();
  const pi: any = {
    registerEntryRenderer() {},
    registerCommand() {},
    events: { on(name: string, handler: any) { events.set(name, handler); } },
    appendEntry() {},
  };
  btwExtension(pi);
  const notices: string[] = [];
  await events.get("local-btw/open/v1")({
    ctx: {
      mode: "tui",
      isIdle: () => true,
      model: undefined,
      ui: { notify(message: string) { notices.push(message); } },
    },
  });
  assert.deepEqual(notices, ["No model selected"]);
});

test("renderer makes the side exchange visibly distinct", () => {
  const component = renderBtwEntry({
    data: { question: "What changed?", answer: "Only the display.", model: "test-model", timestamp: 0 },
  }, { expanded: false }, theme);
  const lines = component.render(80).join("\n");
  assert.match(lines, /BTW \/ SIDE QUESTION/);
  assert.match(lines, /QUESTION\s+What changed\?/);
  assert.match(lines, /ANSWER\s+Only the display\./);
});

test("side-answer fenced code uses the shared numbered Markdown renderer", () => {
  initTheme(undefined, false);
  const restore = installMarkdownLineNumbers();
  try {
    const component = renderBtwEntry({
      data: {
        question: "Show me",
        answer: "```ts\nconst answer = 42;\n```",
        model: "test-model",
        timestamp: 0,
      },
    }, { expanded: false }, theme);
    assert.match(stripVTControlCharacters(component.render(80).join("\n")), /1 │ const answer = 42;/);
  } finally {
    restore();
  }
});
