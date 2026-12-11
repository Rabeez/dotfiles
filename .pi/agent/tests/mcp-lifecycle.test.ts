import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createMcpExtension, getPackageDir } from "@earendil-works/pi-coding-agent";
import { EVENTS } from "../lib/contracts/events.ts";

const root = getPackageDir();
class MemoryTransport {
  private messages = new Set<(value: any) => void>();
  private closes = new Set<() => void>();
  private closed = false;
  async start() {}
  onMessage(fn: (value: any) => void) { this.messages.add(fn); return () => this.messages.delete(fn); }
  onClose(fn: () => void) { this.closes.add(fn); return () => this.closes.delete(fn); }
  onError() { return () => {}; }
  async send(message: any) {
    if (message.id === undefined) return;
    const result = message.method === "initialize" ? { protocolVersion: message.params.protocolVersion, capabilities: {}, serverInfo: { name: "fixture", version: "1" } } : {};
    queueMicrotask(() => { for (const fn of this.messages) fn({ jsonrpc: "2.0", id: message.id, result }); });
  }
  async close() { if (this.closed) return; this.closed = true; for (const fn of this.closes) fn(); }
}
const bundled = await import(pathToFileURL(join(root, "dist/bundle/index.js")).href);

for (const [name, factory] of [["source", createMcpExtension], ["bundle", bundled.createMcpExtension]] as const) {
  test(`native MCP ${name} bridge reports actual zero-tool readiness and transport disconnect`, { timeout: 10000 }, async () => {
    const handlers = new Map<string, any>();
    const bus = new Map<string, Set<(event: any) => void>>();
    const snapshots: any[] = [];
    let onConnected!: () => void;
    let onDisconnected!: () => void;
    const connected = new Promise<void>((resolve) => { onConnected = resolve; });
    const disconnected = new Promise<void>((resolve) => { onDisconnected = resolve; });
    const server = new MemoryTransport();
    const logDir = await mkdtemp(join(tmpdir(), "pi-mcp-bridge-"));
    const pi: any = {
      on: (event: string, fn: any) => handlers.set(event, fn),
      events: {
        on(event: string, fn: any) { const set = bus.get(event) ?? new Set(); set.add(fn); bus.set(event, set); return () => set.delete(fn); },
        emit(event: string, value: any) {
          if (event === EVENTS.mcpStatus) {
            snapshots.push(value);
            if (value.servers.some((s: any) => s.state === "connected")) onConnected();
            if (value.servers.some((s: any) => s.state === "disconnected")) onDisconnected();
          }
          for (const fn of bus.get(event) ?? []) fn(value);
        },
      },
      registerCommand() {}, registerTool() {}, registerToolRenderer() {},
      getMcpServers: () => [], getAllTools: () => [], getActiveTools: () => [], setActiveTools() {},
    };
    factory({
      loadConfig: () => ({ servers: [{ name: "fixture", config: { command: "never-spawned", env: { SECRET: "never-export-this" } }, source: "test", scope: "global" }], errors: [] }),
      logPath: join(logDir, "mcp.log"),
      createTransport: () => server,
    })(pi);
    try {
      await handlers.get("session_start")({}, { cwd: logDir, hasUI: false, ui: { notify() {} } });
      await connected;
      const ready = snapshots.find((value) => value.servers.some((s: any) => s.state === "connected"));
      assert.equal(ready.servers[0].toolCount, 0);
      assert.equal(ready.servers[0].enabled, true);
      assert.doesNotMatch(JSON.stringify(snapshots), /never-export-this|SECRET|never-spawned/);
      const count = snapshots.length;
      pi.events.emit(EVENTS.mcpStatusRequest, {});
      assert.ok(snapshots.length > count);
      await server.close();
      await disconnected;
      await handlers.get("session_shutdown")();
      const after = snapshots.length;
      pi.events.emit(EVENTS.mcpStatusRequest, {});
      assert.equal(snapshots.length, after, "disposed sessions must not publish");
    } finally {
      await handlers.get("session_shutdown")();
      await server.close();
    }
  });
}
