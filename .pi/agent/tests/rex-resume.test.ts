import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { registerRexResume, resumeSequence } from "../extensions/rex-resume.ts";

test("resume reports follow the OSC 7577 hash specification without revealing the token", () => {
  const body = "pid=74877:time=1795543200:clear=1";
  const token = "dummy-token-replace-me";
  assert.equal(resumeSequence(body, token),
    `\x1b]7577;${body}:mac=${createHash("sha256").update(`${body}:${token}`).digest("hex")}\x1b\\`);
  assert.equal(resumeSequence(body, token).includes(token), false);
});

test("Pi reports persisted sessions, refreshes on switches, and clears on quit but not reload", () => {
  const handlers = new Map<string, any>();
  const written: string[] = [];
  let persisted = true;
  const id = "b29f9695-5cd0-4464-97b9-2cc623b951df";
  const ctx = {
    mode: "tui", cwd: "/project with spaces",
    sessionManager: { getSessionId: () => id, getSessionFile: () => "/session.jsonl" },
  };
  registerRexResume({ on(name: string, fn: any) { handlers.set(name, fn); } }, {
    token: "test-token", pid: 123, now: () => 123000,
    exists: () => persisted, write: (s) => { written.push(s); },
  });
  handlers.get("session_start")({}, ctx);
  const argv = ["pi", "--session", id].map((s) => Buffer.from(s).toString("base64")).join(",");
  assert.match(written.at(-1)!, new RegExp(`argv=${argv}`));
  assert.ok(written.at(-1)!.includes(`cwd=${Buffer.from(ctx.cwd).toString("base64")}`));
  const count = written.length;
  handlers.get("session_shutdown")({ reason: "reload" }, ctx);
  assert.equal(written.length, count);
  handlers.get("session_shutdown")({ reason: "quit" }, ctx);
  assert.ok(written.at(-1)!.includes(":clear=1:"));
  persisted = false;
  handlers.get("session_start")({}, ctx);
  assert.ok(written.at(-1)!.includes(":clear=1:"));
  handlers.get("turn_end")({}, { ...ctx, mode: "rpc" });
  assert.equal(written.length, count + 2);
});

test("unsupported terminals register no resume hooks", () => {
  registerRexResume({ on() { assert.fail("No token means no hooks"); } }, {
    pid: 1, now: Date.now, exists: () => true, write() { assert.fail(); },
  });
});
