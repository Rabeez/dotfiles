import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { lspConfigPath, lspRuntimePath, manageLsp, toggleLspServer } from "../lib/command-palette/lsp.ts";

test("LSP configuration prefers the current agent directory and supports the legacy fallback", () => {
  assert.equal(lspConfigPath({ PI_CODING_AGENT_DIR: "/primary", PI_AGENT_DIR: "/legacy" }), "/primary/lsp.json");
  assert.equal(lspConfigPath({ PI_AGENT_DIR: "/legacy" }), "/legacy/lsp.json");
});

test("palette toggles do not write through tracked config symlinks and show effective state", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-lsp-palette-"));
  try {
    const source = join(directory, "tracked.json");
    const configPath = join(directory, "lsp.json");
    const original = '{"version":1,"servers":[{"id":"ruff","bin":"ruff","enabled":true},{"id":"json","bin":"json","enabled":false}]}\n';
    await writeFile(source, original);
    await symlink(source, configPath);
    assert.equal(await toggleLspServer(configPath, "json"), true);
    assert.equal(await toggleLspServer(configPath, "ruff"), false);
    const overrides = JSON.parse(await readFile(lspRuntimePath(configPath), "utf8"));
    assert.deepEqual(overrides, { version: 1, enabled: { json: true, ruff: false } });
    let reloads = 0;
    await manageLsp({ ui: { notify() {} }, async reload() { reloads++; } }, async (_ctx, items) => {
      assert.equal(items.find((item) => item.id === "ruff")?.category, "OFF");
      assert.equal(items.find((item) => item.id === "json")?.category, "ON");
      return items.find((item) => item.id === "ruff");
    }, configPath);
    assert.equal(reloads, 1);
    assert.equal(await readFile(source, "utf8"), original);
    assert.equal(await readFile(configPath, "utf8"), original);
    assert.deepEqual(JSON.parse(await readFile(lspRuntimePath(configPath), "utf8")).enabled, { json: true, ruff: true });
    let allow = false;
    let idle = false;
    const steps: string[] = [];
    const busyCtx = {
      isIdle: () => idle,
      abort() { steps.push("abort"); },
      async waitForIdle() { steps.push("wait"); idle = true; },
      async reload() { steps.push("reload"); },
      ui: {
        notify() {},
        async select(title: string, options: string[]) {
          assert.match(title, /Changing ruff reloads Pi/);
          steps.push("confirm");
          return options[allow ? 1 : 0];
        },
      },
    };
    await manageLsp(busyCtx, async () => undefined, configPath);
    assert.deepEqual(steps, []);
    await manageLsp(busyCtx, async (_ctx, items) => items[0], configPath);
    assert.deepEqual(steps, ["confirm"]);
    assert.equal(JSON.parse(await readFile(lspRuntimePath(configPath), "utf8")).enabled.ruff, true);
    allow = true;
    await manageLsp(busyCtx, async (_ctx, items) => items[0], configPath);
    assert.deepEqual(steps, ["confirm", "confirm", "abort", "wait", "reload"]);
    assert.equal(JSON.parse(await readFile(lspRuntimePath(configPath), "utf8")).enabled.ruff, false);
    await assert.rejects(toggleLspServer(configPath, "unknown"), /Unknown LSP server/);
    await writeFile(lspRuntimePath(configPath), '{"version":1,"enabled":{"ruff":"false"}}');
    await assert.rejects(toggleLspServer(configPath, "ruff"), /Invalid LSP runtime overrides/);
    assert.equal(await readFile(source, "utf8"), original);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
