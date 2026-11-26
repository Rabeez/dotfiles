import assert from "node:assert/strict";
import test from "node:test";

import installLastModel, {
  hasExplicitModel,
  isSubagentChild,
  persistGlobalModel,
  restoreGlobalModel,
} from "../extensions/last-model.ts";

function settings(initial: { defaultProvider?: string; defaultModel?: string } = {}) {
  let current = { ...initial };
  return {
    getGlobalSettings: () => ({ ...current }),
    setDefaultModelAndProvider(provider: string, modelId: string) {
      current = { defaultProvider: provider, defaultModel: modelId };
    },
    async flush() {},
    drainErrors: () => [],
  };
}

test("explicit model detection matches Pi's CLI flag", () => {
  assert.equal(hasExplicitModel(["--model", "gpt-5.6-sol"]), true);
  assert.equal(hasExplicitModel(["--models", "openai/*"]), false);
});

test("subagent child detection uses the child marker", () => {
  assert.equal(isSubagentChild({ PI_SUBAGENT_CHILD: "1" }), true);
  assert.equal(isSubagentChild({}), false);
});

test("extension does not override a subagent child's selected model", () => {
  const handlers = new Map<string, any>();
  const pi = {
    on(name: string, handler: any) { handlers.set(name, handler); },
  };

  installLastModel(pi, () => settings(), [], { PI_SUBAGENT_CHILD: "1" });

  assert.equal(handlers.size, 0);
});

test("model selections persist provider and model together", async () => {
  const store = settings();
  await persistGlobalModel(store, { provider: "openai", id: "gpt-5.6-sol" });
  assert.deepEqual(store.getGlobalSettings(), {
    defaultProvider: "openai",
    defaultModel: "gpt-5.6-sol",
  });
});

test("global model replaces a resumed session model", async () => {
  const selected: any[] = [];
  const global = { provider: "openai", id: "gpt-5.6-sol" };
  const result = await restoreGlobalModel(
    { async setModel(model: any) { selected.push(model); return true; } },
    {
      model: { provider: "anthropic", id: "claude-opus-4-7" },
      modelRegistry: { find: () => global },
    },
    settings({ defaultProvider: global.provider, defaultModel: global.id }),
    false,
  );
  assert.equal(result, "restored");
  assert.deepEqual(selected, [global]);
});

test("an explicit startup model becomes the global model", async () => {
  const store = settings({ defaultProvider: "openai", defaultModel: "old" });
  const result = await restoreGlobalModel(
    { async setModel() { throw new Error("unexpected"); } },
    { model: { provider: "anthropic", id: "claude-opus-4-7" } },
    store,
    true,
  );
  assert.equal(result, "current");
  assert.deepEqual(store.getGlobalSettings(), {
    defaultProvider: "anthropic",
    defaultModel: "claude-opus-4-7",
  });
});

test("extension restores sessions and persists later selections", async () => {
  const handlers = new Map<string, any>();
  const store = settings({ defaultProvider: "openai", defaultModel: "gpt-5.6-sol" });
  const selected: any[] = [];
  const pi = {
    on(name: string, handler: any) { handlers.set(name, handler); },
    async setModel(model: any) { selected.push(model); return true; },
  };
  installLastModel(pi, () => store, []);
  await handlers.get("session_start")({ reason: "resume" }, {
    cwd: "/tmp/project",
    model: { provider: "anthropic", id: "claude-opus-4-7" },
    modelRegistry: { find: () => ({ provider: "openai", id: "gpt-5.6-sol" }) },
    ui: { notify() {} },
  });
  assert.equal(selected.length, 1);

  await handlers.get("model_select")({
    model: { provider: "anthropic", id: "restored-session-model" },
    source: "restore",
  }, {
    cwd: "/tmp/project",
    ui: { notify() {} },
  });
  assert.deepEqual(store.getGlobalSettings(), {
    defaultProvider: "openai",
    defaultModel: "gpt-5.6-sol",
  });

  await handlers.get("model_select")({ model: { provider: "opencode", id: "muse" }, source: "set" }, {
    cwd: "/tmp/project",
    ui: { notify() {} },
  });
  assert.deepEqual(store.getGlobalSettings(), {
    defaultProvider: "opencode",
    defaultModel: "muse",
  });
});

test("stale session restoration cannot change the replacement session model", async () => {
  const handlers = new Map<string, any>();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const store = settings({ defaultProvider: "openai", defaultModel: "gpt-5.6-sol" });
  const selected: any[] = [];
  const pi = {
    on(name: string, handler: any) { handlers.set(name, handler); },
    async setModel(model: any) { selected.push(model); return true; },
  };
  installLastModel(pi, () => ({
    ...store,
    async flush() { await gate; },
  }), []);
  const first = handlers.get("session_start")({ reason: "resume" }, {
    cwd: "/a", model: { provider: "anthropic", id: "old" },
    modelRegistry: { find: () => ({ provider: "openai", id: "gpt-5.6-sol" }) }, ui: { notify() {} },
  });
  await handlers.get("session_start")({ reason: "resume" }, {
    cwd: "/b", model: { provider: "openai", id: "gpt-5.6-sol" },
    modelRegistry: { find: () => ({ provider: "openai", id: "gpt-5.6-sol" }) }, ui: { notify() {} },
  });
  release();
  await first;
  assert.deepEqual(selected, []);
});
