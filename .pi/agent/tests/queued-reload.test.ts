import assert from "node:assert/strict";
import test from "node:test";
import { InteractiveMode } from "@earendil-works/pi-coding-agent";
import { installQueuedReload } from "../extensions/queued-reload.ts";

type Host = NonNullable<Parameters<typeof installQueuedReload>[0]>;
const native = InteractiveMode.prototype as unknown as {
  setupEditorSubmitHandler(): void;
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(idle: boolean) {
  let wait = deferred();
  let waits = 0;
  const notices: string[] = [];
  const reloads: string[] = [];
  const defaultEditor = { text: "", onSubmit: async (_text: string) => {}, setText(text: string) { this.text = text; } };
  const prototype = {
    async handleReloadCommand() { reloads.push(defaultEditor.text); },
  };
  const host = Object.assign(Object.create(prototype) as Host, {
    session: { isIdle: idle, waitForIdle() { waits++; return wait.promise; } },
    showStatus(text: string) { notices.push(text); },
    defaultEditor,
    editor: defaultEditor,
  });
  const restore = installQueuedReload(prototype as Host);
  native.setupEditorSubmitHandler.call(host);
  return {
    host, defaultEditor, prototype, restore, notices, reloads, waits: () => waits,
    submitReload: () => defaultEditor.onSubmit(" /reload "),
    settle(isIdle: boolean) {
      host.session.isIdle = isIdle;
      const previous = wait;
      wait = deferred();
      previous.resolve();
    },
  };
}

test("native slash reload remains immediate when idle", async () => {
  const f = fixture(true);
  await f.submitReload();
  assert.deepEqual(f.reloads, [""]);
  assert.equal(f.waits(), 0);
  assert.deepEqual(f.notices, []);
});

test("busy /reload coalesces and waits for all work without clearing the next draft", async () => {
  const f = fixture(false);
  const queued = f.submitReload();
  await f.submitReload();
  assert.deepEqual(f.reloads, []);
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0], /Reload queued/);
  f.defaultEditor.text = "next draft";
  f.settle(false);
  await Promise.resolve();
  assert.equal(f.waits(), 2);
  assert.deepEqual(f.reloads, []);
  f.settle(true);
  await queued;
  assert.deepEqual(f.reloads, ["next draft"]);
});

test("a queued request does not reload after teardown or shutdown", async () => {
  for (const stop of ["restore", "shutdown", "replace"] as const) {
    const f = fixture(false);
    const queued = f.submitReload();
    if (stop === "restore") f.restore();
    if (stop === "shutdown") f.host.shutdownRequested = true;
    if (stop === "replace") f.host.session = { isIdle: true, async waitForIdle() {} };
    f.settle(true);
    await queued;
    assert.deepEqual(f.reloads, [], stop);
  }
});
