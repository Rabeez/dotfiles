import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import questionExtension from "../extensions/question.ts";

const root = getPackageDir();
const { Agent } = await import(pathToFileURL(join(root, "node_modules/@earendil-works/pi-agent-core/dist/index.js")).href);
const { createAssistantMessageEventStream } = await import(pathToFileURL(join(root, "node_modules/@earendil-works/pi-ai/dist/utils/event-stream.js")).href);
const { InteractiveMode } = await import(pathToFileURL(join(root, "dist/modes/interactive/interactive-mode.js")).href);

const params = { questions: [{ question: "Which premise?", header: "Premise", options: [{ label: "A" }, { label: "B" }] }] };
const theme = { fg: (_token: string, text: string) => text, bg: (_token: string, text: string) => text, bold: (text: string) => text };
const userMessage = (text: string) => ({ role: "user", content: [{ type: "text", text }], timestamp: Date.now() });

function response(content: any[], stopReason = "stop"): any {
  return {
    role: "assistant", api: "openai-completions", provider: "test", model: "test", content, stopReason, timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}

test("cancelling stops the real agent loop, skips later tools and prioritizes the next prompt", async () => {
  let question: any;
  questionExtension({ registerTool(value: any) { question = value; } });
  let providerRequests = 0;
  let laterToolCalls = 0;
  let abortCalls = 0;
  let draft = "draft correction";
  let queuedSteering: string[] = [];
  let queuedFollowUps: string[] = [];
  let abortSettled: Promise<void> | undefined;
  const requestUsers: string[][] = [];
  let agent: any;

  // Invoke the actual TUI abort path, not a hand-written replacement for queue
  // restoration. No app, provider, auth, subprocess or network is started.
  const mode: any = {
    compactionQueuedMessages: [],
    editor: { getText: () => draft, setText: (text: string) => { draft = text; } },
    updatePendingMessagesDisplay() {},
    clearAllQueues: InteractiveMode.prototype.clearAllQueues,
    session: {
      clearQueue() {
        const result = { steering: queuedSteering, followUp: queuedFollowUps };
        queuedSteering = []; queuedFollowUps = [];
        agent.clearAllQueues();
        return result;
      },
      abort() { agent.abort(); abortSettled = agent.waitForIdle(); return abortSettled; },
    },
  };
  const ctx = {
    mode: "tui",
    abort() {
      abortCalls++;
      InteractiveMode.prototype.restoreQueuedMessagesToEditor.call(mode, { abort: true });
    },
    ui: {
      custom(factory: any) {
        return new Promise((resolve) => {
          const component = factory({ requestRender() {} }, theme, {}, resolve);
          queuedSteering.push("queued user correction");
          queuedFollowUps.push("queued follow-up");
          agent.steer(userMessage(queuedSteering[0]));
          agent.followUp(userMessage(queuedFollowUps[0]));
          mode.compactionQueuedMessages.push({ mode: "steer", text: "compaction-time correction" });
          component.handleInput("\u001b");
          assert.equal(agent.signal?.aborted, true, "abort must happen in the Esc event, before execute returns");
        });
      },
    },
  };
  const model = { id: "test", name: "test", api: "openai-completions", provider: "test", reasoning: false, input: ["text"], contextWindow: 100_000, maxTokens: 1000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  agent = new Agent({
    initialState: {
      model, systemPrompt: "Test", tools: [
        { ...question, execute: (id: string, args: any, signal: any, update: any) => question.execute(id, args, signal, update, ctx) },
        { name: "later_tool", label: "Must not run", description: "No side effects", parameters: { type: "object", properties: {} }, execute() { laterToolCalls++; return { content: [{ type: "text", text: "unexpected" }] }; } },
      ],
    },
    toolExecution: "sequential",
    streamFn(_model: any, context: any, options: any) {
      // The low-level loop may enter an aborted stream to finalize its abort
      // transcript. Like real providers, never start generation for that signal.
      if (options.signal?.aborted) {
        const message = response([], "aborted");
        message.errorMessage = "Operation aborted";
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "error", reason: "aborted", error: message });
        return stream;
      }
      providerRequests++;
      requestUsers.push(context.messages.filter((m: any) => m.role === "user").map((m: any) => m.content.map((c: any) => c.text ?? "").join("")));
      const message = providerRequests === 1 ? response([
        { type: "toolCall", id: "question-1", name: "question", arguments: params },
        { type: "toolCall", id: "later-1", name: "later_tool", arguments: {} },
      ], "toolUse") : response([{ type: "text", text: "Following the corrected premise." }]);
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "start", partial: message });
      stream.push({ type: "done", reason: message.stopReason, message });
      return stream;
    },
  });

  await agent.prompt("Start from the old premise");
  await abortSettled;
  assert.equal(abortCalls, 1);
  assert.equal(providerRequests, 1, "no model continuation after question cancellation");
  assert.equal(laterToolCalls, 0, "later calls in the same batch are aborted");
  assert.equal(agent.hasQueuedMessages(), false);
  assert.equal(agent.state.isStreaming, false);
  assert.match(draft, /queued user correction/);
  assert.match(draft, /queued follow-up/);
  assert.match(draft, /compaction-time correction/);
  assert.match(draft, /draft correction/);
  assert.ok(agent.state.messages.some((m: any) => m.role === "toolResult" && m.toolName === "question" && m.content.some((c: any) => /Agent halted/.test(c.text ?? ""))));

  await agent.prompt("Actually, the premise was wrong. Use this instead.");
  assert.equal(providerRequests, 2);
  assert.equal(requestUsers[1].at(-1), "Actually, the premise was wrong. Use this instead.");
  assert.ok(!requestUsers[1].includes("queued user correction"), "restored drafts must not auto-run as steering");
});
