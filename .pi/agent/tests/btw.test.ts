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

test("side question opens as a green tool card and only its header toggles it", () => {
  const entry = { data: { question: "What changed?", answer: "Only the display.", model: "test-model", timestamp: 0 } };
  const colored = { ...theme, fg: (token: string, text: string) => {
    const ansi = token === "success" ? 32 : token === "mdLink" ? 34 : token === "text" ? 37 : undefined;
    return ansi ? `\x1b[${ansi}m${text}\x1b[39m` : text;
  } };
  const component = renderBtwEntry(entry, { expanded: false }, colored)!;
  const lines = component.render(80).join("\n");
  assert.match(lines, /╭ .*\x1b\[32m▾ Side question/);
  assert.match(lines, /\x1b\[34mQuestion\x1b\[39m[\s\S]*What changed\?/);
  assert.match(lines, /\x1b\[34mAnswer\x1b\[39m[\s\S]*Only the display\./);
  assert.doesNotMatch(lines, /\x1b\[(32|34)m(?:What changed\?|Only the display\.)/);

  const click = (y: number) => ({ type: "click", button: "left", x: 5, y, screenX: 5, screenY: y,
    width: 80, height: 10, shift: false, alt: false, ctrl: false } as const);
  component.handleMouse(click(3));
  assert.match(component.render(80).join("\n"), /Only the display/);
  component.handleMouse(click(0));
  // Pi rebuilds entry renderers on invalidation; the local disclosure survives.
  const restored = renderBtwEntry({ ...entry }, { expanded: false }, colored)!;
  const collapsed = restored.render(80);
  assert.equal(collapsed.length, 1);
  assert.match(collapsed[0], /\x1b\[32m▸ Side question\x1b\[39m · \x1b\[37mWhat changed\?\x1b\[39m/);
  restored.handleMouse(click(0));
  assert.match(restored.render(80).join("\n"), /Only the display/);
  assert.match(renderBtwEntry(entry, { expanded: true }, colored)!.render(24).join("\n"), /▾ Side question/);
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
    assert.ok(component);
    assert.match(stripVTControlCharacters(component.render(80).join("\n")), /1 │ const answer = 42;/);
  } finally {
    restore();
  }
});
