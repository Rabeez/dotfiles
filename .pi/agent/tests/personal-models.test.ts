import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FAVORITE_MODELS } from "../lib/command-palette/favorite-models.ts";

test("favorites and all configured role models use the two personal providers", () => {
  const settings = JSON.parse(readFileSync(new URL("../settings.template.json", import.meta.url), "utf8"));
  const allowed = new Set(["opencode/big-pickle", "openai/gpt-6.1-sol"]);
  assert.deepEqual(new Set(FAVORITE_MODELS.map((m) => `${m.provider}/${m.modelId}`)), allowed);
  assert.equal(FAVORITE_MODELS.length, 2);
  assert.ok(allowed.has(`${settings.defaultProvider}/${settings.defaultModel}`));
  assert.equal(settings.subagents.watchdog.enabled, true);
  assert.ok(allowed.has(settings.subagents.watchdog.main.model));
  for (const role of Object.values(settings.subagents.agentOverrides) as any[]) {
    if (!role.disabled) assert.ok(role.model === "inherit" || allowed.has(role.model));
  }
});
