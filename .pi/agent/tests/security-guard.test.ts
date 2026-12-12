import assert from "node:assert/strict";
import test from "node:test";
import { Key, matchesKey, visibleWidth } from "@earendil-works/pi-tui";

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

test("guard preserves RPC confirmation and fails closed without UI", async () => {
  let handler: any;
  securityGuard({ on(name: string, callback: any) { if (name === "tool_call") handler = callback; } });

  const blocked = await handler({ toolName: "bash", input: { command: "git reset --hard" } }, { hasUI: false });
  assert.equal(blocked.block, true);

  const prompts: string[] = [];
  const approved = await handler({ toolName: "read", input: { path: ".env" } }, {
    hasUI: true,
    mode: "rpc",
    ui: { async confirm(title: string) { prompts.push(title); return true; } },
  });
  assert.equal(approved, undefined);
  assert.deepEqual(prompts, ["Approve protected action?"]);
});

test("TUI approval keeps actions visible as long details scroll and the terminal resizes", async () => {
  let handler: any;
  securityGuard({ on(name: string, callback: any) { if (name === "tool_call") handler = callback; } });
  const command = `git reset --hard ${"long argument ".repeat(200)}\nfake control \u001b[2J\nFINAL-LINE`;
  const event = { toolName: "bash", input: { command } };
  const keys = {
    matches(data: string, name: string) {
      return (name === "tui.select.confirm" && matchesKey(data, Key.enter))
        || (name === "tui.select.down" && matchesKey(data, Key.down));
    },
  };
  function run(inspect: (component: any, terminal: { rows: number }) => void) {
    return handler(event, { mode: "tui", hasUI: true, ui: {
      custom(factory: any, options: any) {
        assert.equal(options.overlay, true);
        assert.deepEqual(options.blocked, { kind: "permission", message: "Approve protected action?" });
        return new Promise((resolve, reject) => {
          const terminal = { rows: 24 };
          try {
            const component = factory({ terminal, requestRender() {} }, { fg: (_: string, s: string) => s }, keys, resolve);
            inspect(component, terminal);
          } catch (error) { reject(error); }
        });
      },
    } });
  }

  const denied = await run((component, terminal) => {
    const first = component.render(72);
    assert.ok(first.length <= terminal.rows);
    assert.match(first.join("\n"), /hard Git reset/);
    assert.match(first.join("\n"), /\[Deny\]  Allow once/);
    assert.ok(!first.join("\n").includes("FINAL-LINE"));
    component.handleInput("\u001b[6~"); // Page Down
    assert.notDeepEqual(component.render(72), first);
    terminal.rows = 7;
    component.handleInput("\u001b[F"); // End
    const last = component.render(32);
    assert.ok(last.length <= terminal.rows);
    assert.ok(last.every((line: string) => visibleWidth(line) <= 32));
    assert.match(last.join("\n"), /FINAL-LINE/);
    assert.match(last.join("\n"), /\\u\{1b\}\[2J/);
    assert.match(last.join("\n"), /\[Deny\]  Allow once/);
    component.handleInput("\r");
  });
  assert.deepEqual(denied, { block: true, reason: "Blocked hard Git reset" });

  assert.equal(await run((component) => {
    component.render(72);
    component.handleInput("\u001b[C");
    assert.match(component.render(72).join("\n"), /\[Allow once\]/);
    component.handleInput("\r");
  }), undefined);
  assert.equal((await run((component) => {
    component.render(72);
    component.handleInput("\u001b[C");
    component.handleInput("\u001b");
  })).block, true);
});

test("a failed or dismissed approval overlay does not allow the tool call", async () => {
  let handler: any;
  securityGuard({ on(name: string, callback: any) { if (name === "tool_call") handler = callback; } });
  const event = { toolName: "read", input: { path: ".env" } };
  for (const custom of [async () => undefined, async () => { throw new Error("not available"); }]) {
    assert.equal((await handler(event, { mode: "tui", hasUI: true, ui: { custom } })).block, true);
  }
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

  const toggle = eventHandlers.get("local-security/auto-approve-toggle/v1");
  let allow = false;
  const busyCtx = {
    ...ctx,
    isIdle: () => false,
    ui: {
      ...ctx.ui,
      async select(title: string, options: string[]) {
        assert.match(title, /without asking first/);
        return options[allow ? 1 : 0];
      },
    },
  };
  await toggle({ ctx: busyCtx }); // Tightening permission needs no confirmation.
  const blocked = await handlers.get("tool_call")({ toolName: "bash", input: { command: "git reset --hard" } }, { hasUI: false });
  assert.equal(blocked.block, true);
  assert.equal(autoApproveFromEntries(entries), false);
  await toggle({ ctx: busyCtx });
  assert.equal(autoApproveFromEntries(entries), false);
  allow = true;
  await toggle({ ctx: busyCtx });
  assert.equal(autoApproveFromEntries(entries), true);
});
