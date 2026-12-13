import { TOAST_ICONS, type Toast } from "./dispatcher.ts";

/** Pure transition accounting. No filesystem/network, rendering or model data. */
export class ToastObserver {
  private servers = new Map<string, string>();
  private pressure = new Map<string, boolean>();
  private startupSync = "";
  private readonly emit: (toast: Toast) => void;
  constructor(emit: (toast: Toast) => void) { this.emit = emit; }

  lsp(event: any): void {
    if (event?.version !== 1 || !Array.isArray(event.servers)) return;
    for (const server of event.servers) {
      if (typeof server.serverId !== "string" || typeof server.root !== "string") continue;
      const key = `lsp:${server.serverId}:${server.root}`;
      const before = this.servers.get(key);
      this.servers.set(key, server.state);
      if (before === server.state || server.reason === "shutdown") continue;
      if (!["attached", "detached", "failed"].includes(server.state)) continue;
      this.emit({ key, message: `${TOAST_ICONS.lsp} LSP · ${server.serverId} ${server.state}`, variant: server.state === "attached" ? "success" : server.state === "failed" ? "error" : "warning" });
    }
  }

  mcp(event: any): void {
    if (event?.version !== 1 || !Array.isArray(event.servers)) return;
    const seen = new Set<string>();
    for (const server of event.servers) {
      if (typeof server.name !== "string" || typeof server.state !== "string") continue;
      const key = `mcp:${server.name}`;
      seen.add(key);
      const before = this.servers.get(key);
      this.servers.set(key, server.state);
      if (before === server.state) continue;
      if (["starting", "connecting"].includes(server.state) && (!before || ["starting", "connecting"].includes(before))) continue;
      this.emit({ key, message: `${TOAST_ICONS.mcp} MCP · ${server.name} ${server.state}`, variant: server.state === "connected" ? "success" : server.state === "failed" ? "error" : "warning" });
    }
    for (const [key] of this.servers) if (key.startsWith("mcp:") && !seen.has(key)) {
      this.servers.delete(key);
      this.emit({ key, message: `${TOAST_ICONS.mcp} MCP · ${key.slice(4)} removed`, variant: "info" });
    }
  }

  context(ctx: any): void {
    const usage = ctx.getContextUsage?.();
    const percent = usage?.percent;
    if (typeof percent !== "number" || !Number.isFinite(percent)) return;
    const key = `context:${ctx.model?.provider}/${ctx.model?.id}/${usage.contextWindow}`;
    this.threshold(key, percent >= 75, `${TOAST_ICONS.context} Context · ${percent.toFixed(1)}% used`);
  }

  quota(event: any): void {
    if (typeof event?.provider !== "string" || !Array.isArray(event.windows)) return;
    const usingCredits = event.usingCredits === true;
    const windows = event.windows.filter((window: any) => typeof window?.label === "string" && Number.isFinite(window.usedPercent));
    if (event.provider === "openai-codex" && windows.length) {
      this.threshold(`quota:${event.provider}:credits`, usingCredits,
        `${TOAST_ICONS.quota} Codex free quota exhausted · using credits`, "warning");
    }
    for (const window of windows) {
      const key = `quota:${event.provider}:${window.label}`;
      const high = window.usedPercent >= 90 || window.limited === true;
      this.threshold(key, high && !usingCredits,
        `${TOAST_ICONS.quota} Quota · ${event.provider} ${window.label} ${window.usedPercent.toFixed(1)}% used${window.limited ? " · limited" : ""}`);
    }
  }

  footer(event: any): void {
    const value = event?.statuses?.["session-search"] ?? "";
    // Startup uses "Sessions:"; leave periodic "Sessions synced:" updates silent.
    const startupSync = typeof value === "string" && /^Sessions:\s/.test(value) ? value : "";
    if (startupSync === this.startupSync) return;
    this.startupSync = startupSync;
    if (startupSync) this.emit({ key: "sync", message: `${TOAST_ICONS.sync} ${startupSync}`, variant: "success" });
  }

  private threshold(key: string, high: boolean, message: string, variant: "error" | "warning" = "error"): void {
    const before = this.pressure.get(key);
    this.pressure.set(key, high);
    if (high && !before) this.emit({ key, message, variant });
  }
}
