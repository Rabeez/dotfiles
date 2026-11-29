import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SessionManager } from "@earendil-works/pi-coding-agent";

import commandPalette, {
  activateFavoriteModel,
  executeSessionSplit,
  FAVORITE_MODELS,
  favoriteModelLabel,
  filterPaletteItems,
  fuzzyScore,
  IDLE_ONLY_PALETTE_ACTIONS,
  PALETTE_ITEMS,
  preferredRoleGuidance,
  preserveOriginalSession,
  readPreferredSubagentRole,
  resolveFavoriteModels,
  savePreferredSubagentRole,
  SPLIT_SESSION_ACTIONS,
  SplitSessionPickerComponent,
  switchSession,
  SUBAGENT_ROLES,
  SubagentExplanationComponent,
  toggleLspServer,
} from "../extensions/command-palette.ts";

const items = [
  { id: "switch", label: "Switch session", description: "Resume another session", category: "SESSION" },
  { id: "mcp", label: "Manage MCP servers", description: "Connect or disable tools", category: "TOOLS" },
  { id: "quit", label: "Quit Pi", description: "Close the application", category: "SYSTEM" },
];

test("fuzzy filtering matches labels, descriptions, and subsequences", () => {
  assert.deepEqual(filterPaletteItems("switch", items).map((item) => item.id), ["switch"]);
  assert.deepEqual(filterPaletteItems("disable", items).map((item) => item.id), ["mcp"]);
  assert.deepEqual(filterPaletteItems("mcp srv", items).map((item) => item.id), ["mcp"]);
  assert.equal(fuzzyScore("unmatched", items[0]), null);
});

test("palette exposes side questions without changing main context", () => {
  const item = PALETTE_ITEMS.find((candidate) => candidate.id === "conversation.btw");
  assert.deepEqual(item, {
    id: "conversation.btw",
    label: "Ask a side question",
    description: "Get an answer without changing main context",
    category: "CHAT",
  });
});

test("palette exposes one split-session entry", () => {
  const item = PALETTE_ITEMS.find((candidate) => candidate.id === "session.split");
  assert.deepEqual(item, {
    id: "session.split",
    label: "Split session",
    description: "Create and enter a new session with chosen history",
    category: "SESSION",
  });
});

test("palette exposes every distinct session workflow", () => {
  assert.deepEqual(
    PALETTE_ITEMS.filter((item) => item.id.startsWith("session.")).map((item) => item.id),
    [
      "session.switch",
      "session.rename",
      "session.split",
      "session.tree",
      "session.compact",
    ],
  );
  assert.deepEqual(SPLIT_SESSION_ACTIONS.map((action) => action.nativeCommandLabel), [
    "/new", "/fork", "/clone", "/handoff",
  ]);
});

test("focused handoff never falls back to chat dispatch without command context", async () => {
  let paletteCommand: any;
  let customCalls = 0;
  const sent: Array<{ content: string; options: unknown }> = [];
  const notices: string[] = [];
  const pi = {
    registerCommand(name: string, options: any) {
      if (name === "palette") paletteCommand = options;
    },
    registerShortcut() {},
    sendUserMessage(content: string, options: unknown) { sent.push({ content, options }); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    ui: {
      notify(message: string) { notices.push(message); },
      async custom(factory: any) {
        const call = customCalls++;
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return (data === "enter" && action === "tui.select.confirm")
                || (data === "down" && action === "tui.select.down");
            },
          },
          (item: any) => { selected = item; },
        );
        if (call === 0) component.handleInput("split session");
        else {
          component.handleInput("down");
          component.handleInput("down");
          component.handleInput("down");
        }
        component.handleInput("enter");
        return selected;
      },
    },
  });

  assert.deepEqual(sent, []);
  assert.match(notices.at(-1) ?? "", /newSession is unavailable/);
});

test("palette exposes the plan mode toggle", () => {
  const item = PALETTE_ITEMS.find((candidate) => candidate.id === "mode.plan");
  assert.deepEqual(item, {
    id: "mode.plan",
    label: "Toggle plan mode",
    description: "Switch read-only exploration mode on or off",
    category: "MODE",
  });
});

test("palette exposes session-scoped auto-approve", () => {
  assert.deepEqual(PALETTE_ITEMS.find((candidate) => candidate.id === "security.auto-approve"), {
    id: "security.auto-approve",
    label: "Toggle auto-approve",
    description: "Bypass protected-action prompts for this session",
    category: "MODE",
  });
});

test("every palette action has an explicit busy policy", () => {
  const busySafe = PALETTE_ITEMS
    .map((item) => item.id)
    .filter((id) => !IDLE_ONLY_PALETTE_ACTIONS.has(id));
  assert.deepEqual(busySafe, [
    "security.auto-approve",
    "subagent.select",
    "subagent.explain",
    "model.favorites",
    "session.switch",
    "session.rename",
    "app.quit",
  ]);
});

test("palette exposes subagent selection, explanation, and fleet navigation", () => {
  assert.deepEqual(
    PALETTE_ITEMS.filter((item) => item.id.startsWith("subagent.")).map((item) => item.id),
    ["subagent.select", "subagent.explain", "subagent.fleet"],
  );
});

test("six subagent roles have distinct Catppuccin semantic colors", () => {
  assert.deepEqual(SUBAGENT_ROLES.map((role) => role.id), [
    "scout",
    "researcher",
    "worker",
    "reviewer",
    "oracle",
    "delegate",
  ]);
  assert.equal(new Set(SUBAGENT_ROLES.map((role) => role.colorToken)).size, 6);
});

test("subagent explanation is read-only and closes with q or escape", () => {
  const closed: string[] = [];
  const theme = {
    bold: (text: string) => text,
    fg: (_token: string, text: string) => text,
    style: (text: string) => text,
  };
  const keybindings = { matches: (data: string, action: string) => data === "esc" && action === "tui.select.cancel" };
  const component = new SubagentExplanationComponent(theme, keybindings, () => closed.push("closed"));
  const rendered = component.render(88).join("\n");
  for (const role of SUBAGENT_ROLES) assert.match(rendered, new RegExp(role.id));
  assert.match(rendered, /Read: yes/);
  component.handleInput("q");
  component.handleInput("esc");
  assert.deepEqual(closed, ["closed", "closed"]);
});

test("wide split-session picker explains history behavior and selects a mode", () => {
  const selected: unknown[] = [];
  const theme = {
    bold: (text: string) => text,
    fg: (_token: string, text: string) => text,
    style: (text: string) => text,
  };
  const keybindings = {
    matches(data: string, action: string) {
      return (data === "esc" && action === "tui.select.cancel")
        || (data === "enter" && action === "tui.select.confirm")
        || (data === "up" && action === "tui.select.up")
        || (data === "down" && action === "tui.select.down");
    },
  };
  const component = new SplitSessionPickerComponent(theme, keybindings, (action) => selected.push(action));
  const rendered = component.render(120).join("\n");
  for (const action of SPLIT_SESSION_ACTIONS) {
    assert.match(rendered, new RegExp(action.label));
    assert.match(rendered, new RegExp(action.nativeCommandLabel.replace("/", "\\/")));
  }
  assert.match(rendered, /complete active branch/);
  assert.match(rendered, /summarized prompt only/);
  assert.ok(rendered.split("\n")[0].length >= 104);
  component.handleInput("down");
  component.handleInput("down");
  component.handleInput("enter");
  assert.equal((selected[0] as any).id, "clone");
});

test("preferred subagent persistence preserves unrelated appearance settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-subagent-role-"));
  const configPath = join(directory, "appearance.json");
  await writeFile(configPath, `${JSON.stringify({ compactTools: false, subagentRole: "scout" }, null, 2)}\n`);
  assert.equal(await readPreferredSubagentRole(configPath), "scout");
  await savePreferredSubagentRole("oracle", configPath);
  assert.deepEqual(JSON.parse(await readFile(configPath, "utf8")), {
    compactTools: false,
    subagentRole: "oracle",
  });
});

test("preferred-role guidance is ephemeral system-prompt context", () => {
  assert.match(preferredRoleGuidance("oracle"), /preferred role is `oracle`/i);
});

test("ctrl+p dispatches only the palette command to obtain command context", async () => {
  const commands: string[] = [];
  const shortcuts = new Map<string, any>();
  const sent: Array<{ content: string; options: unknown }> = [];
  const pi = {
    registerCommand(name: string) { commands.push(name); },
    registerShortcut(name: string, options: any) { shortcuts.set(name, options); },
    sendUserMessage(content: string, options: unknown) { sent.push({ content, options }); },
  };

  commandPalette(pi);
  assert.deepEqual(commands, ["palette"]);
  assert.deepEqual([...shortcuts.keys()], ["ctrl+p"]);
  await shortcuts.get("ctrl+p").handler({});
  assert.deepEqual(sent, [{ content: "/palette", options: { expandPromptTemplates: true } }]);
});

test("busy favorite-model selection calls the model API without sending chat text", async () => {
  let paletteCommand: any;
  const selectedModels: any[] = [];
  let customCall = 0;
  const model = { provider: "opencode", id: "big-pickle" };
  const pi = {
    events: { emit() {} },
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    async setModel(value: any) { selectedModels.push(value); return true; },
    sendUserMessage() { throw new Error("favorite selection must not send chat text"); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => false,
    model: { provider: "openai", id: "gpt-6.1-sol" },
    modelRegistry: {
      find(provider: string, id: string) {
        return provider === model.provider && id === model.id ? model : undefined;
      },
    },
    ui: {
      notify() {},
      async custom(factory: any) {
        const query = customCall++ === 0 ? "favorite models" : "opencode pickle";
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return data === "enter" && action === "tui.select.confirm";
            },
          },
          (item: any) => { selected = item; },
        );
        component.handleInput(query);
        component.handleInput("enter");
        return selected;
      },
    },
  });

  assert.deepEqual(selectedModels, [model]);
});

test("busy idle-only actions do not dispatch slash commands", async () => {
  let paletteCommand: any;
  const sent: string[] = [];
  const notices: string[] = [];
  const pi = {
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage(content: string) { sent.push(content); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => false,
    ui: {
      notify(message: string) { notices.push(message); },
      async custom(factory: any) {
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return data === "enter" && action === "tui.select.confirm";
            },
          },
          (item: any) => { selected = item; },
        );
        component.handleInput("open subagent fleet");
        component.handleInput("enter");
        return selected;
      },
    },
  });

  assert.deepEqual(sent, []);
  assert.match(notices.at(-1) ?? "", /idle/);
});

test("local palette actions use events instead of slash commands", async () => {
  let paletteCommand: any;
  const emitted: Array<{ name: string; data: any }> = [];
  const pi = {
    events: { emit(name: string, data: any) { emitted.push({ name, data }); } },
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("local palette actions must not send chat text"); },
  };
  commandPalette(pi);
  const ctx = {
    mode: "tui",
    isIdle: () => true,
    ui: {
      notify() {},
      async custom(factory: any) {
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return data === "enter" && action === "tui.select.confirm";
            },
          },
          (item: any) => { selected = item; },
        );
        component.handleInput("toggle plan mode");
        component.handleInput("enter");
        return selected;
      },
    },
  };
  await paletteCommand.handler("", ctx);
  assert.equal(emitted[0]?.name, "local-plan/toggle/v1");
  assert.equal(emitted[0]?.data.ctx, ctx);
});

test("split-session picker starts an empty native session", async () => {
  let paletteCommand: any;
  let customCalls = 0;
  let newSessions = 0;
  const pi = {
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("empty split should use command context"); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => true,
    ui: {
      notify() {},
      async custom(factory: any) {
        const call = customCalls++;
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return data === "enter" && action === "tui.select.confirm";
            },
          },
          (item: any) => { selected = item; },
        );
        if (call === 0) component.handleInput("split session");
        component.handleInput("enter");
        return selected;
      },
    },
    async newSession() { newSessions += 1; return { cancelled: false }; },
  });

  assert.equal(newSessions, 1);
});

test("clone split uses ctx.fork at the current leaf without chat dispatch", async () => {
  let paletteCommand: any;
  const forks: Array<{ id: string; options: unknown }> = [];
  let customCalls = 0;
  const pi = {
    registerCommand(name: string, options: any) { if (name === "palette") paletteCommand = options; },
    registerShortcut() {},
    sendUserMessage() { throw new Error("clone must not dispatch chat text"); },
  };
  commandPalette(pi);

  await paletteCommand.handler("", {
    mode: "tui",
    isIdle: () => true,
    ui: {
      notify() {},
      async custom(factory: any) {
        const call = customCalls++;
        let selected: any;
        const component = factory(
          { requestRender() {} },
          {},
          {
            matches(data: string, action: string) {
              return (data === "enter" && action === "tui.select.confirm")
                || (data === "down" && action === "tui.select.down");
            },
          },
          (item: any) => { selected = item; },
        );
        if (call === 0) component.handleInput("split session");
        else {
          component.handleInput("down");
          component.handleInput("down");
        }
        component.handleInput("enter");
        return selected;
      },
    },
    sessionManager: { getLeafId: () => "leaf-42" },
    async fork(id: string, options: unknown) { forks.push({ id, options }); return { cancelled: false }; },
  });

  assert.deepEqual(forks, [{ id: "leaf-42", options: { position: "at" } }]);
});

test("every split category preserves the original session byte-for-byte", async () => {
  for (const action of SPLIT_SESSION_ACTIONS) {
    const directory = await mkdtemp(join(tmpdir(), `pi-split-${action.id}-`));
    const originalPath = join(directory, "original.jsonl");
    const targetPath = join(directory, `${action.id}.jsonl`);
    const original = `${JSON.stringify({ type: "session", id: "original" })}\n${JSON.stringify({ type: "message", id: "user-1", message: { role: "user", content: [{ type: "text", text: "Keep me" }] } })}\n`;
    await writeFile(originalPath, original);

    const createTarget = async () => {
      await writeFile(targetPath, `${JSON.stringify({ type: "session", id: action.id, parentSession: originalPath })}\n`);
      return { cancelled: false };
    };
    const ctx: any = {
      mode: "tui",
      model: { id: "test-model" },
      sessionManager: {
        getSessionFile: () => originalPath,
        getLeafId: () => "user-1",
        getBranch: () => [{
          id: "user-1",
          type: "message",
          timestamp: new Date().toISOString(),
          message: { role: "user", content: [{ type: "text", text: "Keep me" }] },
        }],
        buildSessionContext: () => ({
          messages: [{ role: "user", content: [{ type: "text", text: "Keep me" }] }],
        }),
      },
      async newSession(options?: any) {
        const result = await createTarget();
        await options?.withSession?.({
          ui: { setEditorText() {}, notify() {} },
        });
        return result;
      },
      async fork() { return createTarget(); },
      ui: {
        notify() {},
        input: async () => "Continue safely",
        editor: async (_title: string, prompt: string) => prompt,
        async custom(factory: any) {
          if (action.id === "handoff") return "Generated handoff prompt";
          let selected: any;
          const component = factory(
            { requestRender() {} },
            {},
            { matches: (data: string, command: string) => data === "enter" && command === "tui.select.confirm" },
            (item: any) => { selected = item; },
          );
          component.handleInput("enter");
          return selected;
        },
      },
    };

    await executeSessionSplit({}, ctx, action);

    assert.equal(await readFile(originalPath, "utf8"), original, `${action.id} changed the original session`);
    assert.notEqual(targetPath, originalPath);
    assert.match(await readFile(targetPath, "utf8"), new RegExp(`"id":"${action.id}"`));
  }
});

test("Pi's native session manager gives every split category a distinct file", async () => {
  for (const action of SPLIT_SESSION_ACTIONS) {
    const directory = await mkdtemp(join(tmpdir(), `pi-native-split-${action.id}-`));
    const source = SessionManager.create(directory, directory);
    const leafId = source.appendMessage({
      role: "user",
      content: [{ type: "text", text: "Original conversation" }],
      timestamp: Date.now(),
    });
    const originalPath = source.getSessionFile()!;
    const original = await readFile(originalPath);

    let targetPath: string;
    if (action.id === "clone") {
      const clone = SessionManager.open(originalPath, directory);
      targetPath = clone.createBranchedSession(leafId)!;
    } else {
      const target = SessionManager.create(directory, directory, { parentSession: originalPath });
      target.appendMessage({
        role: "user",
        content: [{ type: "text", text: `${action.id} session` }],
        timestamp: Date.now(),
      });
      targetPath = target.getSessionFile()!;
    }

    assert.notEqual(targetPath, originalPath, `${action.id} reused the original session path`);
    assert.deepEqual(await readFile(originalPath), original, `${action.id} changed the original session bytes`);
    assert.match(await readFile(targetPath, "utf8"), new RegExp(`"parentSession":"${originalPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  }
});

test("split preservation restores and rejects an overwritten original session", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-split-overwrite-"));
  const originalPath = join(directory, "original.jsonl");
  const original = "original session bytes\n";
  const notices: string[] = [];
  await writeFile(originalPath, original);

  await assert.rejects(
    preserveOriginalSession({
      sessionManager: { getSessionFile: () => originalPath },
      ui: { notify(message: string) { notices.push(message); } },
    }, async () => {
      await writeFile(originalPath, "replacement session\n");
    }),
    /attempted to overwrite the original session/,
  );

  assert.equal(await readFile(originalPath, "utf8"), original);
  assert.match(notices.at(-1) ?? "", /attempted to overwrite/);
});

test("busy session switching warns and uses ctx.switchSession without chat dispatch", async () => {
  const switched: string[] = [];
  const notices: Array<{ message: string; level: string }> = [];
  const ctx = {
    mode: "tui",
    cwd: "/repo",
    isIdle: () => false,
    sessionManager: { getSessionDir: () => "/sessions", getSessionFile: () => "/sessions/current.jsonl" },
    async switchSession(path: string) { switched.push(path); return { cancelled: false }; },
    ui: {
      notify(message: string, level: string) { notices.push({ message, level }); },
      async custom(factory: any) {
        let selected: any;
        const component = factory(
          { requestRender() {} }, {},
          { matches: (data: string, action: string) => data === "enter" && action === "tui.select.confirm" },
          (item: any) => { selected = item; },
        );
        component.handleInput("enter");
        return selected;
      },
    },
  };
  await switchSession(ctx, [{
    path: "/sessions/other.jsonl",
    name: "Other",
    firstMessage: "",
    messageCount: 4,
    modified: new Date(),
  }]);

  assert.equal(switched.length, 1);
  assert.equal(switched[0], "/sessions/other.jsonl");
  assert.deepEqual(notices, [{
    message: "Switching sessions will stop the current response",
    level: "warning",
  }]);
});

test("favorite models resolve exact catalog entries without changing the catalog", () => {
  const available = new Map([
    ["opencode/big-pickle", { provider: "opencode", id: "big-pickle" }],
  ]);
  const registry = { find: (provider: string, modelId: string) => available.get(`${provider}/${modelId}`) };
  const choices = resolveFavoriteModels(registry, available.get("opencode/big-pickle"));

  assert.equal(choices.length, FAVORITE_MODELS.length);
  assert.equal(choices[0].current, true);
  assert.equal(choices[0].provider, "opencode");
  assert.equal(choices[0].model?.id, "big-pickle");
  assert.equal(choices[1].provider, "openai");
  assert.equal(choices[1].modelId, "gpt-6.1-sol");
  assert.equal(choices.at(-1)?.model, undefined);
  assert.equal(available.size, 1);
});

test("favorite labels identify the provider and model as one choice", () => {
  assert.deepEqual(FAVORITE_MODELS.map(favoriteModelLabel), [
    "OpenCode / Big Pickle",
    "OpenAI / GPT-6.1 Sol",
  ]);
});

test("activating a favorite changes only the current session model", async () => {
  const model = { provider: "openai", id: "gpt-6.1-sol" };
  const selected: unknown[] = [];
  const notices: string[] = [];
  const pi = { async setModel(value: unknown) { selected.push(value); return true; } };
  const ctx = { ui: { notify(message: string) { notices.push(message); } } };

  const success = await activateFavoriteModel(pi, ctx, {
    provider: "openai",
    modelId: "gpt-6.1-sol",
    modelLabel: "GPT-6.1 Sol",
    providerLabel: "OpenAI",
    model,
    current: false,
  });

  assert.equal(success, true);
  assert.deepEqual(selected, [model]);
  assert.deepEqual(notices, ["Switched to OpenAI / GPT-6.1 Sol"]);
});

test("LSP toggles persist in runtime overrides without changing the server definition", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-palette-"));
  const configPath = join(directory, "lsp.json");
  await writeFile(configPath, `${JSON.stringify({ version: 1, servers: [{ id: "gopls", enabled: true, bin: "gopls" }] }, null, 2)}\n`);

  assert.equal(await toggleLspServer(configPath, "gopls"), false);
  const disabled = JSON.parse(await readFile(join(directory, "lsp.runtime.json"), "utf8"));
  assert.deepEqual(disabled, { version: 1, enabled: { gopls: false } });
  assert.deepEqual(JSON.parse(await readFile(configPath, "utf8")).servers[0], { id: "gopls", enabled: true, bin: "gopls" });
  assert.equal(await toggleLspServer(configPath, "gopls"), true);
});
