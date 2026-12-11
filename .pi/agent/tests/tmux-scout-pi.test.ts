import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { readScoutSessionContext } from "../extensions/tmux-scout-pi.ts";

const repo = join(import.meta.dirname, "../../..");
const hook = join(repo, "scripts/integrations/tmux/tmux-scout-pi-hook.js");
const scoutDir = join(repo, ".config/tmux/plugins/tmux-scout");

function runHook(home: string, payload: Record<string, unknown>): void {
  execFileSync(process.execPath, [hook], {
    input: JSON.stringify(payload),
    env: {
      ...process.env,
      HOME: home,
      TMUX_PANE: "%999999",
      TMUX_SCOUT_BRIDGE: "0",
      TMUX_SCOUT_DIR: scoutDir,
    },
    stdio: ["pipe", "ignore", "pipe"],
  });
}

function session(home: string): any {
  const status = JSON.parse(readFileSync(join(home, ".tmux-scout/status.json"), "utf8"));
  return status.sessions["pi-session"];
}

test("bridge context restores Pi's persisted session name", () => {
  assert.deepEqual(readScoutSessionContext({
    cwd: "/tmp/project",
    sessionManager: {
      getSessionId: () => "session-id",
      getSessionName: () => "Preparing for Phase 2",
    },
  }, { cwd: "/old", sessionId: "", sessionTitle: undefined }), {
    cwd: "/tmp/project",
    sessionId: "pi-session-id",
    sessionTitle: "Preparing for Phase 2",
  });
});

test("local Pi hook records lifecycle without modifying tmux-scout", () => {
  const home = mkdtempSync(join(tmpdir(), "tmux-scout-pi-"));
  const base = {
    session_id: "pi-session",
    cwd: "/tmp/hackathon",
    pid: process.pid,
  };
  try {
    runHook(home, { ...base, hook_event_name: "SessionStart", session_title: "hackathon" });
    runHook(home, { ...base, hook_event_name: "SessionInfoChanged", session_title: "Build the demo" });
    assert.equal(session(home).sessionTitle, "Build the demo");

    runHook(home, {
      ...base,
      hook_event_name: "UserPromptSubmit",
      prompt: "finish the project",
      session_title: "Build the demo",
    });
    runHook(home, { ...base, hook_event_name: "QuestionAsked", question_text: "Choose an implementation" });
    let current = session(home);
    assert.equal(current.agentType, "pi");
    assert.equal(current.pid, process.pid);
    assert.equal(current.tmuxPane, "%999999");
    assert.equal(current.workingDirectory, "/tmp/hackathon");
    assert.equal(current.sessionTitle, "Build the demo");
    assert.equal(current.phase, "waitingForAnswer");

    runHook(home, { ...base, hook_event_name: "PostToolUse" });
    runHook(home, { ...base, hook_event_name: "Stop", last_assistant_message: "done" });
    current = session(home);
    assert.equal(current.phase, "completed");
    assert.equal(current.lastAssistantMessage, "done");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
