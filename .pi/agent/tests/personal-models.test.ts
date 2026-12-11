import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FAVORITE_MODELS } from "../lib/command-palette/favorite-models.ts";

const settings = () => JSON.parse(readFileSync(new URL("../settings.template.json", import.meta.url), "utf8"));

test("main default and favorite coding models use the Codex provider", () => {
  const config = settings();
  const expected = new Set(["opencode/big-pickle", "openai-codex/gpt-6.1-sol", "openai-codex/gpt-6.2-sol"]);
  assert.deepEqual(new Set(FAVORITE_MODELS.map((model) => `${model.provider}/${model.modelId}`)), expected);
  assert.equal(FAVORITE_MODELS.length, expected.size);
  assert.equal(config.defaultProvider, "openai-codex");
  assert.equal(config.defaultModel, "gpt-6.2-sol");
});

test("role-specific defaults use reviewed Codex models and retain delegate inheritance", () => {
  const config = settings().subagents;
  assert.equal(config.defaultProvider, "openai-codex");
  assert.equal(config.defaultModel, "openai-codex/gpt-6.2-sol");
  const expected = {
    scout: ["openai-codex/gpt-6-luna", "low"],
    researcher: ["openai-codex/gpt-6.2-sol", "medium"],
    worker: ["openai-codex/gpt-6.2-sol", "medium"],
    reviewer: ["openai-codex/gpt-6.2-sol", "high"],
    oracle: ["openai-codex/gpt-6.2-astra", "high"],
    "evidence-auditor": ["openai-codex/gpt-6.2-sol", "high"],
  };
  for (const [role, [model, thinking]] of Object.entries(expected)) {
    assert.equal(config.agentOverrides[role].model, model, role);
    assert.equal(config.agentOverrides[role].thinking, thinking, role);
  }
  assert.equal(config.agentOverrides.delegate.model, "inherit");
  assert.equal(config.agentOverrides["evidence-auditor"].disabled, true);
  assert.equal(config.watchdog.enabled, true);
  assert.deepEqual(config.watchdog.main, { model: "openai-codex/gpt-6.2-sol", thinking: "high" });
});
