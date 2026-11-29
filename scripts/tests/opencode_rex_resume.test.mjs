import assert from "node:assert/strict";
import test from "node:test";
import { setupResume } from "../../.config/opencode/rex-agent/resume.js";

test("OpenCode resumes its visible session, switches safely and clears on home/unload", () => {
  let route = { type: "session", sessionID: "ses_one" };
  let poll;
  let listener;
  let stopped = false;
  let cancelled = false;
  const reports = [];
  const dispose = setupResume({
    ui: { router: { current: () => route } },
    data: {
      session: { get: () => ({ location: { directory: "/project" } }) },
      listen: (fn) => { listener = fn; return () => { stopped = true; }; },
    },
  }, {
    token: "test", pid: 123, now: () => 123000, write: (s) => reports.push(s),
    interval: (fn) => { poll = fn; return 1; }, cancel: () => { cancelled = true; },
  });
  const expectedArgv = (id) => ["opencode", "--session", id].map((s) => Buffer.from(s).toString("base64")).join(",");
  assert.ok(reports[0].includes(`argv=${expectedArgv("ses_one")}`));
  poll();
  assert.equal(reports.length, 1, "Unchanged routes do not emit continuously");
  route = { type: "session", sessionID: "ses_two" };
  listener();
  assert.ok(reports.at(-1).includes(`argv=${expectedArgv("ses_two")}`));
  route = { type: "home" };
  poll();
  assert.ok(reports.at(-1).includes(":clear=1:"));
  dispose();
  assert.ok(cancelled && stopped);
});

test("no token means no listeners or reports", () => {
  assert.equal(setupResume({}, {}), undefined);
});
