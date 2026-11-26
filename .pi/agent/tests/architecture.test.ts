import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { readAppearance, savePreferredSubagentRole, updateAppearance } from "../lib/config/appearance.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import { SESSION_ENTRIES, latestCustomEntry } from "../lib/contracts/session-entries.ts";
import { Markdown as HostMarkdown, Text as HostText } from "@earendil-works/pi-tui";

test("appearance updates preserve role and unrelated settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-appearance-"));
  const path = join(directory, "appearance.json");
  await writeFile(path, `${JSON.stringify({ compactTools: false, activityIndicator: true, responsiveFooter: true, subagentRole: "scout", future: 7 }, null, 2)}\n`);
  await savePreferredSubagentRole("oracle", path);
  const sparse = JSON.parse(await readFile(path, "utf8"));
  assert.equal(sparse.future, 7);
  await updateAppearance((current) => ({ ...current, compactTools: true }), path);
  const raw = JSON.parse(await readFile(path, "utf8"));
  const appearance = await readAppearance(path);
  assert.equal(raw.future, 7);
  assert.equal(appearance.subagentRole, "oracle");
  assert.equal(appearance.compactTools, true);
});

test("local event and session-entry contracts remain unique", () => {
  assert.equal(new Set(Object.values(EVENTS)).size, Object.values(EVENTS).length);
  assert.equal(new Set(Object.values(SESSION_ENTRIES)).size, Object.values(SESSION_ENTRIES).length);
});

test("durable custom entries select the latest matching schema", () => {
  const value = latestCustomEntry<{ enabled: boolean }>([
    { type: "custom", customType: SESSION_ENTRIES.autoApprove, data: { enabled: false } },
    { type: "message", data: { enabled: false } },
    { type: "custom", customType: SESSION_ENTRIES.autoApprove, data: { enabled: true } },
  ], SESSION_ENTRIES.autoApprove);
  assert.deepEqual(value, { enabled: true });
});

test("local TUI imports resolve to the installed Pi host constructors", async () => {
  const host = await import("../node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-tui/dist/index.js");
  assert.equal(HostMarkdown, host.Markdown);
  assert.equal(HostText, host.Text);
});
