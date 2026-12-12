import assert from "node:assert/strict";
import test from "node:test";
import { ProviderUsageTracker, providerQuotaWindows, summarizeProviderUsage } from "../lib/visual-polish/provider-usage.ts";

test("Codex footer keeps one used percentage; details retain every window/reset/balance", () => {
  const usage = summarizeProviderUsage(
    "7d:20% left (↺in 6d) 5h:74% left (↺in 3h) credits:$12.00 used cap:OK",
    "openai-codex",
  );
  assert.equal(usage.summary, "80% quota used");
  assert.equal(usage.token, "warning");
  assert.deepEqual(usage.details, ["7d:20% left (↺in 6d)", "5h:74% left (↺in 3h)", "credits:$12.00 used", "cap:OK"]);
  assert.doesNotMatch(usage.summary, /5h|7d|credits|cap|↺|left/);
});

test("Codex uses free quota first and falls back to usable credits", () => {
  const status = "5h:0% left 7d:69% left credits:$500.00/$500.00 cap:OK";
  const usage = summarizeProviderUsage(status, "openai-codex");
  assert.equal(usage.summary, "$500.00 credits");
  assert.equal(usage.token, "muted");
  assert.equal(usage.usingCredits, true);
  assert.deepEqual(usage.details, ["5h:0% left", "7d:69% left", "credits:$500.00", "cap:OK"]);
  assert.equal(summarizeProviderUsage("credits:$500.00", "openai-codex").summary, "");
  assert.equal(summarizeProviderUsage("credits:$500.00", "openrouter").summary, "$500.00 credits");
  for (const cap of ["OK", "REACHED !"]) {
    const free = `5h:10% left 7d:69% left credits:$500.00/$500.00 cap:${cap}`;
    assert.equal(summarizeProviderUsage(free, "openai-codex").summary, "90% quota used");
    assert.deepEqual(providerQuotaWindows(free, "openai-codex").map(({ label }) => label), ["5h", "7d"]);
  }
  assert.equal(summarizeProviderUsage("5h:90% left 7d:0% left credits:$500.00", "openai-codex").usingCredits, true);
  assert.deepEqual(summarizeProviderUsage("credits:$0.00/$0.00", "openai-codex").details, ["credits:$0.00"]);
  assert.deepEqual(providerQuotaWindows(status, "openai-codex").map(({ label }) => label), ["5h", "7d"]);

  for (const replacement of ["credits:$0.00/$0.00 cap:OK", "credits:$500.00/$500.00 ! cap:OK", "credits:$500.00/$500.00 cap:REACHED !"]) {
    const fallback = summarizeProviderUsage(`5h:0% left ${replacement}`, "openai-codex");
    assert.equal(fallback.usingCredits, undefined, replacement);
    assert.match(fallback.summary, /^100% quota used/);
    assert.equal(fallback.token, "error");
  }
});

test("an exhausted longer request window takes priority over a healthy short one", () => {
  const usage = summarizeProviderUsage("5h:90% left 7d:0% left !", "openai-codex");
  assert.equal(usage.summary, "100% quota used !");
  assert.equal(usage.token, "error");
  assert.equal(summarizeProviderUsage("5h:90% left cap:REACHED !", "openai-codex").summary, "10% quota used");
});

test("counts are remaining but currency ratios are used", () => {
  assert.equal(summarizeProviderUsage("premium:7/300 chat:0/100 comp:0/100", "github-copilot").summary, "98% quota used");
  assert.equal(summarizeProviderUsage("budget:$50.00/$200.00", "openrouter").summary, "25% quota used");
  assert.equal(summarizeProviderUsage("budget:$50.00/$0.00 credits:$20.00 used", "openrouter").summary, "");
});

test("short request windows are selected across supported provider label styles", () => {
  for (const provider of ["openai-codex", "anthropic", "zai", "kimi-coding", "ollama-cloud"]) {
    assert.equal(summarizeProviderUsage("7d:30% left 5h:60% left", provider).summary, "40% quota used", provider);
  }
  assert.equal(summarizeProviderUsage("Monthly:$25.00/$100.00 Weekly:$10.00/$20.00 5h Rolling:$1.00/$10.00", "opencode-go").summary, "10% quota used");
  assert.equal(summarizeProviderUsage("week:10% 5h:80% search:0% tools:0%", "synthetic").summary, "90% quota used");
  assert.equal(summarizeProviderUsage("Weekly:30% left", "xai").summary, "70% quota used");
});

test("model-specific and auxiliary allowances do not replace the model's actual budget", () => {
  assert.equal(summarizeProviderUsage("7d-son:20% left 7d-opus:10% left", "anthropic", "claude-sonnet-4-5").summary, "80% quota used");
  assert.equal(summarizeProviderUsage("search:0% tools:0%", "synthetic").summary, "");
  assert.equal(summarizeProviderUsage("5h:85% left Web / month:0/100 !", "zai").summary, "15% quota used");
});

test("provider failures, unknown formats, and balances don't invent percentages", () => {
  for (const status of ["usage unavailable", "balance=$3", "credits:$12.00 used", "cap:OK", "budget:$0.00/$0.00"]) {
    const usage = summarizeProviderUsage(status, "openrouter");
    assert.equal(usage.summary, "", status);
    assert.deepEqual(usage.details, [status]);
  }
  assert.deepEqual(summarizeProviderUsage("", "unsupported"), { details: [], summary: "", token: "muted" });
});

test("ANSI styling is removed without losing sidebar details", () => {
  const usage = summarizeProviderUsage("\x1b[32m5h:20% left\x1b[0m (↺in 1h)", "openai-codex");
  assert.equal(usage.summary, "80% quota used");
  assert.equal(usage.token, "warning");
  assert.deepEqual(usage.details, ["5h:20% left (↺in 1h)"]);
});

test("a provider switch cannot reuse the previous provider's delayed status", () => {
  const tracker = new ProviderUsageTracker();
  assert.equal(tracker.read("openai-codex", "5h:70% left"), "5h:70% left");
  assert.equal(tracker.read("anthropic", "5h:70% left"), "");
  assert.equal(tracker.read("anthropic", "5h:70% left"), "");
  assert.equal(tracker.read("anthropic", "5h:60% left"), "5h:60% left");
  assert.equal(tracker.read("openai-codex", "5h:60% left"), "");
  assert.equal(tracker.read("openai-codex", ""), "");
  assert.equal(tracker.read("openai-codex", "5h:60% left"), "5h:60% left");
});
