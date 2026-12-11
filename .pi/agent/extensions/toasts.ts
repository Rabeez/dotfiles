import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { EVENTS } from "../lib/contracts/events.ts";
import { ToastDispatcher, type ShowToast, type ToastVariant } from "../lib/toasts/dispatcher.ts";
import { ToastObserver } from "../lib/toasts/observer.ts";

let api: Promise<ShowToast> | undefined;
export function loadToastApi(): Promise<ShowToast> {
  return api ??= (async () => {
    const agent = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent");
    const require = createRequire(join(agent, "npm/package.json"));
    const metadata = require("pi-toast/package.json");
    if (metadata.version !== "1.1.1") throw new Error("Review toast compatibility after updating pi-toast@1.1.1");
    const module = await import(pathToFileURL(require.resolve("pi-toast")).href);
    const show = module.showToast ?? module.default?.showToast;
    if (typeof show !== "function") throw new Error("pi-toast API unavailable");
    return show;
  })();
}

export default function toasts(pi: any): void {
  const dispatcher = new ToastDispatcher(loadToastApi);
  const observer = new ToastObserver((toast) => dispatcher.push(toast));
  let active: any;
  let mounted = false;
  const pending = new Map<string, { event: any; handler: (event: any) => void }>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const offs: Array<() => void> = [];
  const subscribe = (name: string, handler: (event: any) => void) => {
    const off = pi.events?.on?.(name, (event: any) => {
      if (mounted) handler(event); else pending.set(name, { event, handler });
    });
    if (typeof off === "function") offs.push(off);
  };
  const variants = new Set<ToastVariant>(["info", "success", "warning", "error"]);
  subscribe(EVENTS.lspStatus, (event) => observer.lsp(event));
  subscribe(EVENTS.mcpStatus, (event) => observer.mcp(event));
  subscribe(EVENTS.providerUsage, (event) => observer.quota(event));
  subscribe(EVENTS.footerStatus, (event) => observer.footer(event));
  subscribe("toast:show", (event) => {
    if (typeof event?.message !== "string") return;
    dispatcher.push({ key: "external", message: ` ${event.message}`, variant: variants.has(event.variant) ? event.variant : "info" });
  });
  pi.on("session_start", (_event: any, ctx: any) => {
    if (ctx.mode !== "tui") return;
    active = ctx;
    ctx.ui.setWidget("local-toasts", (tui: any) => {
      dispatcher.bind(ctx, tui);
      mounted = true;
      for (const { event, handler } of pending.values()) handler(event);
      pending.clear();
      observer.context(ctx);
      pi.events?.emit?.(EVENTS.lspStatusRequest, {});
      pi.events?.emit?.(EVENTS.mcpStatusRequest, {});
      return { render: () => [], invalidate() {}, dispose: () => { mounted = false; dispatcher.dispose(); } };
    });
    timer = setInterval(() => { if (active && mounted) observer.context(active); }, 1000);
    timer.unref?.();
  });
  pi.registerCommand("toast", {
    description: "Show a non-capturing toast: /toast message",
    handler: (args: string) => dispatcher.push({ key: "manual", message: ` ${args.trim() || "Toast notifications are working"}`, variant: "info" }),
  });
  pi.on("session_shutdown", () => {
    active = undefined;
    mounted = false;
    pending.clear();
    if (timer) clearInterval(timer);
    timer = undefined;
    for (const off of offs) off();
    dispatcher.dispose();
  });
}
