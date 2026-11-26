import assert from "node:assert/strict";
import test from "node:test";

import securityGuard, {
  autoApproveFromEntries,
  destructiveCommandReason,
  sensitivePathsForTool,
} from "../extensions/security-guard.ts";

test("credential path detection stays narrow", () => {
  assert.deepEqual(sensitivePathsForTool("read", { path: "Secrets/openai_api_key" }), ["Secrets/openai_api_key"]);
  assert.deepEqual(sensitivePathsForTool("write", { path: ".env.local" }), [".env.local"]);
  assert.deepEqual(sensitivePathsForTool("edit", { path: ".pi/agent/auth.json" }), [".pi/agent/auth.json"]);
  assert.deepEqual(sensitivePathsForTool("grep", { path: "Secrets", pattern: "." }), ["Secrets"]);
  assert.deepEqual(sensitivePathsForTool("grep", { path: ".", include: "Secrets/**" }), ["Secrets/**"]);
  assert.deepEqual(sensitivePathsForTool("grep", { path: ".", include: "Secret?/**" }), ["Secret?/**"]);
  assert.deepEqual(sensitivePathsForTool("find", { path: ".env.production", pattern: "*" }), [".env.production"]);
  assert.deepEqual(sensitivePathsForTool("find", { path: ".", pattern: ".env*" }), [".env*"]);
  assert.deepEqual(sensitivePathsForTool("find", { path: ".", pattern: ".en?" }), [".en?"]);
  assert.deepEqual(sensitivePathsForTool("ls", { path: ".pi/agent/mcp-auth.json" }), [".pi/agent/mcp-auth.json"]);
  assert.deepEqual(sensitivePathsForTool("read", { path: "src/auth.ts" }), []);
  assert.deepEqual(sensitivePathsForTool("apply_patch", {
    patchText: "*** Begin Patch\n*** Update File: .pi/agent/mcp-auth.json\n*** Update File: README.md\n*** End Patch",
  }), [".pi/agent/mcp-auth.json"]);
});

test("only clearly destructive or credential-touching commands require approval", () => {
  assert.equal(destructiveCommandReason("rm -rf build"), "recursive removal");
  assert.equal(destructiveCommandReason("git reset --hard HEAD~1"), "hard Git reset");
  assert.equal(destructiveCommandReason("git clean -fd"), "forced Git clean");
  assert.equal(destructiveCommandReason("git checkout -- file.ts"), "discarding worktree changes");
  assert.equal(destructiveCommandReason("git restore file.ts"), "discarding worktree changes");
  assert.equal(destructiveCommandReason("git restore --staged file.ts"), undefined);
  assert.equal(destructiveCommandReason("git restore --staged --worktree file.ts"), "discarding worktree changes");
  assert.equal(destructiveCommandReason("chmod -R 755 directory"), "recursive permission change");
  assert.equal(destructiveCommandReason("sudo make install"), "elevated command");
  assert.equal(destructiveCommandReason("cat Secrets/token"), "credential path access");
  assert.equal(destructiveCommandReason("npm test"), undefined);
  assert.equal(destructiveCommandReason("git status --short"), undefined);
  assert.equal(destructiveCommandReason("rm build.log"), undefined);
});

test("guard asks in interactive mode and fails closed without UI", async () => {
  let handler: any;
  securityGuard({ on(name: string, callback: any) { if (name === "tool_call") handler = callback; } });

  const blocked = await handler({ toolName: "bash", input: { command: "git reset --hard" } }, { hasUI: false });
  assert.equal(blocked.block, true);

  const prompts: string[] = [];
  const approved = await handler({ toolName: "read", input: { path: ".env" } }, {
    hasUI: true,
    ui: { async confirm(title: string) { prompts.push(title); return true; } },
  });
  assert.equal(approved, undefined);
  assert.deepEqual(prompts, ["Approve protected action?"]);
});

test("auto-approve is session-scoped, persisted, and bypasses guard prompts", async () => {
  const handlers = new Map<string, any>();
  const eventHandlers = new Map<string, any>();
  const commands = new Map<string, any>();
  const entries: unknown[] = [];
  const statuses: unknown[] = [];
  const notices: string[] = [];
  const pi = {
    on(name: string, callback: any) { handlers.set(name, callback); },
    registerCommand(name: string, command: any) { commands.set(name, command); },
    appendEntry(customType: string, data: unknown) { entries.push({ type: "custom", customType, data }); },
    events: {
      on(name: string, callback: any) { eventHandlers.set(name, callback); },
      emit() {},
    },
  };
  securityGuard(pi);
  const ctx = {
    hasUI: true,
    sessionManager: { getBranch: () => [] },
    ui: {
      setStatus(_key: string, value: unknown) { statuses.push(value); },
      notify(message: string) { notices.push(message); },
      async confirm() { throw new Error("auto-approve should bypass confirmation"); },
    },
  };

  handlers.get("session_start")({}, ctx);
  await commands.get("auto-approve").handler("on", ctx);
  assert.equal(await handlers.get("tool_call")({ toolName: "bash", input: { command: "git reset --hard" } }, ctx), undefined);
  assert.equal(autoApproveFromEntries(entries), true);
  assert.deepEqual(statuses, [undefined, "AUTO-APPROVE"]);
  assert.match(notices.at(-1) ?? "", /enabled/i);

  eventHandlers.get("local-security/auto-approve-toggle/v1")({ ctx });
  const blocked = await handlers.get("tool_call")({ toolName: "bash", input: { command: "git reset --hard" } }, { hasUI: false });
  assert.equal(blocked.block, true);
  assert.equal(autoApproveFromEntries(entries), false);
});
