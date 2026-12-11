import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerQuotaReminder } from "../extensions/quota-reminder.ts";
import { codexQuotaFailure, codexQuotaReader, parseCodexQuota } from "../lib/quota-reminder/codex.ts";
import { QuotaReminder, terminalNotification, type QuotaSnapshot } from "../lib/quota-reminder/timer.ts";

const MIN = 60_000;
const GRACE = 15_000;
const START = 1_700_000_000_000;
const unexpected = () => assert.fail("unexpected notification");
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function harness() {
  let now = START;
  let callback: (() => void) | undefined;
  let next = 0;
  const reminder = new QuotaReminder({ now: () => now, schedule: (fn, delay) => {
    callback = fn;
    next = now + delay;
    return () => { callback = undefined; };
  } });
  return { reminder, next: () => callback ? next : undefined, fire: async () => {
    assert.ok(callback, "expected scheduled check");
    now = next;
    const fn = callback;
    callback = undefined;
    fn();
    await flush();
  } };
}
function windows(short?: number, long?: number): QuotaSnapshot {
  return { blocked: short !== undefined || long !== undefined, hardCap: false, windows: [
    { key: "primary", exhausted: short !== undefined, resetsAt: short },
    { key: "secondary", exhausted: long !== undefined, resetsAt: long },
  ] };
}

test("waits for both exhausted windows and confirms via a fresh read", async () => {
  const h = harness();
  const notices: boolean[] = [];
  const reads = [windows(START + 91 * MIN, START + 24 * 60 * MIN), windows()];
  h.reminder.start({ estimate: START + 90 * MIN, read: async () => reads.shift(), idle: () => true, notify: (x) => notices.push(x) });
  await flush();
  assert.equal(h.next(), START + 24 * 60 * MIN + GRACE);
  assert.deepEqual(notices, []);
  await h.fire();
  assert.deepEqual(notices, [true]);
  assert.equal(h.reminder.status(), undefined);
});

test("an estimate alone is never described as verified", async () => {
  const h = harness();
  const notices: boolean[] = [];
  h.reminder.start({ estimate: START + 90 * MIN, read: async () => windows(), idle: () => true, notify: (x) => notices.push(x) });
  await flush();
  assert.equal(h.next(), START + 90 * MIN + GRACE);
  await h.fire();
  assert.deepEqual(notices, [false]);
});

test("does not arm without a reset signal or for a hard cap", async () => {
  const h = harness();
  h.reminder.start({ read: async () => windows(), idle: () => true, notify: unexpected });
  await flush();
  assert.equal(h.next(), undefined);
  h.reminder.start({ estimate: START + MIN, idle: () => true, notify: unexpected,
    read: async () => ({ windows: [], blocked: true, hardCap: true }) });
  await flush();
  assert.equal(h.next(), undefined);
});

test("backs off on a stale exhausted window and stops after bounded checks", async () => {
  const h = harness();
  let calls = 0;
  h.reminder.start({ idle: () => true, notify: unexpected, read: async () => { calls++; return windows(START + MIN); } });
  await flush();
  for (let i = 0; i < 4; i++) await h.fire();
  assert.equal(calls, 5);
  assert.equal(h.next(), undefined);
});

test("defers while Pi runs and cancellation wins against a late response", async () => {
  const h = harness();
  let idle = false;
  let signal!: AbortSignal;
  let deliver!: (value: QuotaSnapshot) => void;
  let calls = 0;
  h.reminder.start({ idle: () => idle, notify: unexpected, read: async (s) => {
    if (++calls === 1) return windows(START + MIN);
    signal = s;
    return new Promise((resolve) => { deliver = resolve; });
  } });
  await flush();
  await h.fire();
  assert.equal(calls, 1);
  idle = true;
  await h.fire();
  assert.equal(calls, 2);
  h.reminder.cancel();
  assert.equal(signal.aborted, true);
  deliver(windows());
  await flush();
  assert.equal(h.next(), undefined);
});

test("Codex parsing rejects unrelated errors and malformed meters", () => {
  assert.deepEqual(codexQuotaFailure("You have hit your ChatGPT usage limit (plus plan). Try again in ~90 min.", START), { estimate: START + 90.5 * MIN });
  assert.deepEqual(codexQuotaFailure("You have hit your ChatGPT usage limit.", START), {});
  assert.equal(codexQuotaFailure("429: too many requests", START), undefined);
  assert.deepEqual(parseCodexQuota({ rate_limit: { allowed: false, primary_window: { reset_at: START / 1000, used_percent: 100 } } }),
    { blocked: true, hardCap: false, windows: [{ key: "primary", exhausted: true, resetsAt: START }] });
  assert.equal(parseCodexQuota({ rate_limit: { primary_window: { reset_at: START / 1000 } } }), undefined);
  assert.equal(parseCodexQuota({ spend_control: { reached: true } })?.hardCap, true);
});

test("usage reads use a fixed GET, no prompt, and never cross accounts", async () => {
  const token = (id: string) => `test.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: id } })).toString("base64url")}.test`;
  let id = "number-one";
  let calls = 0;
  const read = codexQuotaReader(async () => token(id), async (url, options) => {
    calls++;
    assert.equal(url, "https://chatgpt.com/backend-api/wham/usage");
    assert.equal(options?.method, "GET");
    assert.equal(options?.body, undefined);
    assert.equal(new Headers(options?.headers).get("ChatGPT-Account-Id"), "number-one");
    return Response.json({ rate_limit: { primary_window: { used_percent: 0 } } });
  });
  assert.equal((await read(new AbortController().signal))?.windows[0].exhausted, false);
  id = "number-two";
  assert.equal(await read(new AbortController().signal), undefined);
  assert.equal(calls, 1);
});

test("Pi arms only after settlement, and cancels when a later turn succeeds or the session changes", async () => {
  const h = harness();
  const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
  let reads = 0;
  const pi = { on: (name: string, handler: (e: unknown, ctx: unknown) => void) => handlers.set(name, handler),
    getSessionName: () => undefined, registerCommand: () => {} } as unknown as ExtensionAPI;
  registerQuotaReminder(pi, { inRex: () => true, send: assert.fail, test: () => () => {}, read: () => async () => {
    reads++;
    return windows(START + MIN);
  } }, h.reminder);
  const emit = (name: string, event: unknown = {}, mode = "tui") => handlers.get(name)?.(event, { mode, cwd: "/project", isIdle: () => true });
  const turnError = { message: { role: "assistant", provider: "openai-codex", stopReason: "error", errorMessage: "You have hit your ChatGPT usage limit." } };
  const settle = () => { emit("agent_before_settle", { outcome: "error" }); emit("agent_settled", { aborted: false }); };
  emit("agent_start");
  emit("turn_end", turnError);
  assert.equal(reads, 0);
  settle();
  await flush();
  assert.equal(reads, 1);
  assert.ok(h.next());
  emit("agent_start");
  emit("turn_end", { message: { role: "assistant", stopReason: "toolUse", provider: "anthropic" } });
  assert.equal(h.next(), undefined);
  emit("turn_end", turnError);
  settle();
  emit("session_shutdown");
  await flush();
  assert.equal(h.next(), undefined);
  emit("turn_end", turnError, "rpc");
  settle();
  assert.equal(reads, 2);
});

test("Rex OSC 777 removes control bytes and field separators", () => {
  assert.equal(terminalNotification("A;B", "line\x1b\nend\x07"), "\x1b]777;notify;A B;line  end \x07");
});
