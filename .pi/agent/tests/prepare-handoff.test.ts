import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SessionManager, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { parseHandoffDraft, persistHandoff } from "../../../custom_agent_stuff/lib/handoff.ts";
import { registerPrepareHandoff } from "../extensions/prepare-handoff.ts";
import sessionName from "../extensions/session-name.ts";
import { autoApproveFromEntries } from "../extensions/security-guard.ts";
import { IDLE_ONLY_PALETTE_ACTIONS, PALETTE_ITEMS } from "../lib/command-palette/catalog.ts";

const brief = `# Handoff: Render a report

## Objective
Produce a PDF report.

## Research Findings and Current State
The existing renderer accepts a template and output filename. Preserve this interface.

## Decisions and Constraints
Use the existing renderer; do not add dependencies.

## Implementation Steps
1. Update report.ts to call the existing renderer.

## Verification
Run npm test; expect the report tests to pass.

## Review Gates
Present the final PDF for the user to check before publishing.

## Open Questions
None
`;
function fixture(reply: string, options: { abort?: boolean; cancelSwitch?: boolean; writeError?: boolean; kickoffError?: boolean; intervention?: boolean; cancel?: boolean } = {}) {
  const session = SessionManager.inMemory();
  const add = (role: "user" | "assistant", text: string) => session.appendMessage({
    role, content: [{ type: "text", text }], timestamp: Date.now(), stopReason: "stop",
  } as Parameters<typeof session.appendMessage>[0]);
  add("user", "Plan the report.");
  add("assistant", "Use the existing renderer.");
  const cutoff = session.getLeafId();
  const calls: string[] = [];
  const prompts: string[] = [];
  const titles: (string | undefined)[] = [];
  const notices: string[] = [];
  const events = new Map<string, (...args: any[]) => any>();
  const commands = new Map<string, (args: string, ctx: ExtensionCommandContext) => Promise<void>>();
  let id: string;
  let cancel: () => void;
  const pi = {
    registerEntryRenderer: () => {},
    on: (name: string, fn: (...args: any[]) => any) => events.set(name, fn),
    registerCommand: (name: string, command: { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }) => commands.set(name, command.handler),
    sendUserMessage: () => assert.fail("Preparation must not start a live agent turn"),
    appendEntry: (customType: string, data: string) => {
      calls.push("receipt");
      assert.equal(customType, "handoff-receipt");
      assert.equal(data, `Handoff ${id}\n/saved/brief.md`);
    },
  } as unknown as ExtensionAPI;
  const ui = {
    notify: (message: string) => notices.push(message),
    custom: (factory: any) => new Promise(resolve => {
      const loader = factory({ requestRender() {} }, { fg: (_: string, text: string) => text }, {}, (result: unknown) => { loader.dispose(); resolve(result); });
      cancel = () => loader.handleInput("\x1b");
    }),
  };
  const ctx = {
    mode: "tui", model: {}, ui, isIdle: () => true,
    sessionManager: {
      getSessionFile: () => "/saved/research.jsonl",
      getSessionId: () => session.getSessionId(),
      getEntries: () => session.getEntries(), getLeafId: () => session.getLeafId(),
    },
    modelRegistry: { complete: async (_model: any, request: any, settings: any) => {
      assert.equal(request.tools, undefined);
      assert.equal(settings.cacheRetention, "none");
      assert.match(request.messages[0].content, /Plan the report/);
      prompts.push(request.systemPrompt);
      calls.push("author");
      await Promise.resolve();
      if (options.intervention) add("user", "Wait, I changed my mind.");
      if (options.cancel) { cancel(); settings.signal.throwIfAborted(); }
      return { stopReason: options.abort ? "aborted" : "stop", content: [{ type: "text", text: reply }] };
    } },
    newSession: async ({ parentSession, setup, withSession }: NonNullable<Parameters<ExtensionCommandContext["newSession"]>[0]>) => {
      calls.push("switch");
      assert.equal(parentSession, "/saved/research.jsonl");
      assert.equal(session.getLeafId(), cutoff);
      if (options.cancelSwitch) return { cancelled: true };
      events.get("session_shutdown")!();
      const replacement = SessionManager.inMemory();
      const replacementEvents = new Map<string, (...args: any[]) => void>();
      sessionName({
        getSessionName: () => replacement.getSessionName(),
        on: (name: string, handler: (...args: any[]) => void) => replacementEvents.set(name, handler),
        registerCommand() {},
      });
      await setup?.(replacement);
      replacementEvents.get("session_start")!();
      const autoApproveAtStart = autoApproveFromEntries(replacement.getEntries());
      assert.equal(session.getSessionName(), undefined);
      assert.equal(autoApproveFromEntries(session.getEntries()), false);
      await withSession?.({ ui, sendUserMessage: async (message: string) => {
        assert.equal(autoApproveAtStart, true, "auto-approve must already be on at kickoff");
        titles.push(replacement.getSessionName());
        replacementEvents.get("before_agent_start")!({ prompt: message }, {
          model: {}, modelRegistry: { complete: () => calls.push("title generation") },
        });
        calls.push("kickoff");
        assert.ok(message.startsWith(`Handoff ${id}\n`));
        assert.match(message, /\/saved\/brief\.md/);
        assert.match(message, /review gate/);
        assert.ok(message.includes(`original Pi session "${session.getSessionId()}"`));
        assert.match(message, /Only if needed/);
        assert.doesNotMatch(message, /output filename/);
        if (options.kickoffError) throw new Error("cannot submit");
      } } as unknown as Parameters<NonNullable<typeof withSession>>[0]);
      return { cancelled: false };
    },
  } as unknown as ExtensionCommandContext;
  registerPrepareHandoff(pi, async (markdown, _state, handoffId) => {
    assert.ok(handoffId);
    id = handoffId;
    assert.ok(prompts[0].includes(id));
    calls.push("save");
    assert.ok(markdown.includes(`- Handoff ID: ${id}`));
    assert.ok(markdown.includes(`Original Pi session ID: "${session.getSessionId()}"`));
    assert.ok(markdown.includes(`Last research branch entry ID before handoff: "${cutoff}"`));
    assert.match(markdown, /Session JSONL: "\/saved\/research.jsonl"/);
    assert.ok(markdown.endsWith(brief.slice(brief.indexOf("## Objective"))));
    if (options.writeError) throw new Error("write failed");
    return "/saved/brief.md";
  });
  return { calls, commands: [...commands.keys()], notices, prompts, titles, run: (name = "prepare-handoff-e2e", focus = "") => commands.get(name)!(focus, ctx) };
}

test("both handoff commands have matching idle-only palette actions", () => {
  assert.deepEqual(fixture(brief).commands, ["prepare-handoff-doc-only", "prepare-handoff-e2e"]);
  for (const [name, label] of [["prepare-handoff-doc-only", "Prepare Handoff Doc Only"], ["prepare-handoff-e2e", "Prepare Handoff -e2e"]]) {
    assert.equal(PALETTE_ITEMS.find(item => item.id === `session.${name}`)?.label, label);
    assert.equal(IDLE_ONLY_PALETTE_ACTIONS.has(`session.${name}`), true);
  }
});

test("doc only shows the same receipt and stays in the source session", async () => {
  const f = fixture(brief);
  await f.run("prepare-handoff-doc-only", "Keep the existing renderer");
  assert.deepEqual(f.calls, ["author", "save", "receipt"]);
  assert.match(f.prompts[0], /Focus: Keep the existing renderer/);
  assert.deepEqual(f.notices, []);
});

test("one isolated generation, then save, switch and submit with the Markdown title already set", async () => {
  const f = fixture(brief.replace("Render a report", "Render the Q4 report (PDF) ###"));
  await f.run();
  assert.deepEqual(f.notices, []);
  assert.deepEqual(f.calls, ["author", "save", "receipt", "switch", "kickoff"]);
  assert.deepEqual(f.titles, ["Handoff: Render the Q4 report (PDF)"]);
  assert.match(f.prompts[0], /do not review, renegotiate, or ask for approval/);
  assert.match(f.prompts[0], /Research Findings and Current State/);
  assert.deepEqual(f.notices, []);
});

test("invalid output, interruption, cancellation or failed write never triggers a retry or launch", async () => {
  for (const f of [fixture("Not Markdown"), fixture(brief, { abort: true }), fixture(brief, { cancel: true }),
    fixture(brief, { intervention: true }), fixture(brief, { writeError: true })]) {
    await f.run();
    assert.equal(f.calls.filter(call => call === "author").length, 1);
    assert.equal(f.calls.includes("switch"), false);
    assert.equal(f.notices.length, 1);
  }
});

test("cancelled switch or failed submission preserves the saved path without a second launch", async () => {
  for (const options of [{ cancelSwitch: true }, { kickoffError: true }]) {
    const f = fixture(brief, options);
    await f.run();
    assert.equal(f.calls.filter(call => call === "switch").length, 1);
    assert.match(f.notices[0], /\/saved\/brief\.md/);
  }
});

test("headings inside fenced code cannot satisfy the validator; saved briefs are distinct and private", async (t) => {
  assert.throws(() => parseHandoffDraft(brief.replace("## Verification\nRun npm test; expect the report tests to pass.", "```md\n## Verification\nFake\n```")), /sections/);
  assert.throws(() => parseHandoffDraft(brief.replace("None\n", "What is the target?\n")), /Open Questions/);
  const state = await mkdtemp(join(tmpdir(), "agent-handoff-test-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const a = await persistHandoff(brief, state);
  const b = await persistHandoff(brief, state);
  assert.notEqual(a, b);
  assert.equal(await readFile(a, "utf8"), brief);
  assert.equal((await stat(a)).mode & 0o777, 0o600);
  const id = "be5ac091-8956-4fe3-ad25-2bcc2adbaabb";
  const final = await persistHandoff(brief, state, id);
  assert.equal(final, join(state, "agent-handoffs", `handoff-${id}`, "brief.md"));
  assert.equal(await readFile(final, "utf8"), brief);
});
