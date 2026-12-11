import assert from "node:assert/strict";
import { hostname } from "node:os";
import test from "node:test";
import { setupHandoff } from "../../.config/opencode/prepare-handoff/handoff.js";

const brief = `# Handoff: Reports
## Objective
Render a PDF.
## Research Findings and Current State
The existing renderer uses the report template in templates/report.md.
## Decisions and Constraints
Use the existing renderer.
## Implementation Steps
1. Update the report template.
## Verification
Run npm test and confirm PDF coverage passes.
## Review Gates
None
## Open Questions
None
`;

function fixture({
  draft = brief,
  remote = false,
  change = false,
  failKickoff = false,
  failSave = false,
  badAck = false,
} = {}) {
  let commands,
    active = "research";
  const history = [
    { id: "r1", type: "user", text: "Investigate existing renderer." },
    {
      id: "r2",
      type: "assistant",
      content: [{ type: "text", text: "Use existing renderer." }],
    },
  ];
  const actions = [],
    notices = [];
  const model = { id: "fixture", providerID: "fixture" };
  const api = {
    keymap: {
      layer: (factory) => {
        commands = factory().commands;
      },
    },
    ui: {
      toast: { show: (toast) => notices.push(toast) },
      router: {
        current: () => ({ type: "session", sessionID: active }),
        navigate: (route) => {
          actions.push("navigate");
          active = route.sessionID;
        },
      },
    },
    data: {
      session: {
        status: () => "idle",
        sync: async () => {},
        prompt: async ({ sessionID, text, files, delivery }) => {
          assert.equal(delivery, "queue");
          assert.equal(
            sessionID,
            "execution",
            "no prompt may be sent to the source chat",
          );
          assert.equal(active, sessionID);
          actions.push("kickoff");
          assert.match(text, /^Handoff [0-9a-f-]{36}\n/);
          assert.match(text, /\/fixture\/brief\.md/);
          assert.deepEqual(files, [
            { uri: "file:///fixture/brief.md", name: "brief.md" },
          ]);
          assert.match(
            text,
            /Only if needed.*original OpenCode session "research"/,
          );
          assert.doesNotMatch(text, /templates\/report\.md|"execution"/);
          if (failKickoff) throw new Error("offline");
          return {
            id: "kickoff",
            sessionID: badAck ? "unexpected" : sessionID,
          };
        },
      },
    },
    client: {
      server: {
        info: async () => ({
          pid: process.pid,
          hostname: remote ? "remote" : hostname(),
        }),
      },
      session: {
        get: async () => ({ model, location: { directory: "/project" } }),
        context: async () => [...history],
        create: async (input) => {
          actions.push("create");
          assert.deepEqual(input, {
            model,
            location: { directory: "/project" },
          });
          return { id: "execution" };
        },
        generate: async ({ sessionID, prompt }) => {
          actions.push("author");
          assert.equal(sessionID, "research");
          assert.match(prompt, /Investigate existing renderer\./);
          assert.match(prompt, /"researchCutoff":"r2"/);
          if (change) history.push({ id: "extra", type: "user", text: "Wait" });
          assert.match(
            prompt,
            /do not review, renegotiate, or ask for approval/,
          );
          return { text: draft };
        },
      },
    },
  };
  setupHandoff(api, async (markdown, _state, id) => {
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.ok(markdown.includes(`- Handoff ID: ${id}`));
    assert.match(markdown, /Original OpenCode session ID: "research"/);
    assert.match(markdown, /Last research message ID before handoff: "r2"/);
    assert.match(markdown, /opencode session export/);
    assert.ok(markdown.endsWith(brief.slice(brief.indexOf("## Objective"))));
    actions.push("save");
    if (failSave) throw new Error("disk error");
    return "/fixture/brief.md";
  });
  return {
    commands,
    actions,
    notices,
    active: () => active,
    run: (name = "prepare-handoff-e2e", focus) =>
      commands.find((command) => command.slash.name === name).run(focus),
  };
}

test("OpenCode palette and slash share a clean, acknowledged in-place handoff", async () => {
  const f = fixture();
  assert.deepEqual(
    f.commands.map((c) => [c.slash.name, c.title, c.palette]),
    [
      ["prepare-handoff-doc-only", "Prepare Handoff Doc Only", true],
      ["prepare-handoff-e2e", "Prepare Handoff -e2e", true],
    ],
  );
  await f.run("prepare-handoff-e2e", "test focus");
  assert.deepEqual(f.actions, [
    "author",
    "save",
    "create",
    "navigate",
    "kickoff",
  ]);
  assert.equal(f.active(), "execution");
  assert.match(
    f.notices.at(-1).message,
    /^Handoff [0-9a-f-]{36}\n\/fixture\/brief\.md$/,
  );
});

test("OpenCode doc only shows the same two-line receipt without creating or opening a session", async () => {
  const f = fixture();
  await f.run("prepare-handoff-doc-only", "test focus");
  assert.deepEqual(f.actions, ["author", "save"]);
  assert.equal(f.active(), "research");
  assert.equal(f.notices.length, 2);
  assert.match(f.notices[0].message, /^Preparing handoff [0-9a-f-]{36}$/);
  assert.match(
    f.notices[1].message,
    /^Handoff [0-9a-f-]{36}\n\/fixture\/brief\.md$/,
  );
});

test("OpenCode guards remote servers, invalid output, write failures, and research races", async () => {
  for (const input of [
    { remote: true },
    { change: true },
    { failSave: true },
    { draft: "Not Markdown" },
  ]) {
    const f = fixture(input);
    await f.run();
    assert.equal(f.active(), "research");
    assert.equal(f.actions.includes("create"), false);
    assert.equal(f.notices.at(-1).variant, "error");
  }
});

test("OpenCode reports the saved brief and target on kickoff failure without retrying", async () => {
  for (const options of [{ failKickoff: true }, { badAck: true }]) {
    const f = fixture(options);
    await f.run();
    assert.equal(f.actions.filter((step) => step === "create").length, 1);
    assert.match(
      f.notices.at(-1).message,
      /\/fixture\/brief\.md[\s\S]*Target: execution/,
    );
  }
});
