import { copyToClipboard, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { confirmAndSettle, confirmIfBusy } from "../command-palette/busy.ts";
import type { PaletteItem, SplitSessionAction } from "../command-palette/catalog.ts";
import { preserveOriginalSession } from "./preservation.ts";

export async function copySessionId(ctx: ExtensionContext, copy = copyToClipboard): Promise<void> {
  const id = ctx.sessionManager.getSessionId();
  if (!id) {
    ctx.ui.notify("No session ID available", "warning");
    return;
  }
  try {
    await copy(id);
  } catch {
    ctx.ui.notify("Unable to copy session ID", "error");
    return;
  }
  ctx.ui.notify("Session ID copied", "info");
}

type PaletteSelector = (
  ctx: any,
  items: PaletteItem[],
  title?: string,
) => Promise<PaletteItem | undefined>;

function relativeTime(date: Date): string {
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604_800) return `${Math.floor(seconds / 86_400)}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function requireCommandMethod(ctx: any, name: string): ((...args: any[]) => Promise<any>) | undefined {
  const method = ctx[name];
  if (typeof method === "function") return method.bind(ctx);
  ctx.ui.notify(`${name} is unavailable from this Pi UI context`, "error");
  return undefined;
}

function entryText(entry: any): string {
  const content = entry?.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((part: any) => part?.type === "text").map((part: any) => part.text).join(" ");
}

function sessionTreeItems(nodes: any[], depth = 0): PaletteItem[] {
  return nodes.flatMap((node: any) => {
    const entry = node.entry;
    const item = {
      id: entry.id,
      label: `${"  ".repeat(depth)}${entryText(entry).replace(/\s+/g, " ").trim() || entry.type.replaceAll("_", " ")}`,
      description: new Date(entry.timestamp).toLocaleString(),
      category: entry.type.toUpperCase(),
    };
    return [item, ...sessionTreeItems(node.children ?? [], depth + 1)];
  });
}

async function forkSession(ctx: any, selectPalette: PaletteSelector): Promise<void> {
  const fork = requireCommandMethod(ctx, "fork");
  if (!fork) return;
  const messages = ctx.sessionManager.getBranch()
    .filter((entry: any) => entry.type === "message" && entry.message?.role === "user")
    .map((entry: any) => ({
      id: entry.id,
      label: entryText(entry).replace(/\s+/g, " ").trim() || "User message",
      description: new Date(entry.timestamp).toLocaleString(),
      category: "MESSAGE",
    }));
  const selected = await selectPalette(ctx, messages, "Fork from message");
  if (selected && await confirmIfBusy(ctx, "Fork session", "Forking and switching now will stop the current operation.")) {
    await preserveOriginalSession(ctx, () => fork(selected.id, { position: "at" }));
  }
}

async function cloneSession(ctx: any): Promise<void> {
  const fork = requireCommandMethod(ctx, "fork");
  if (!fork) return;
  if (!ctx.sessionManager.getLeafId()) {
    ctx.ui.notify("There is no active conversation to clone", "warning");
    return;
  }
  // Settle before reading the leaf so the clone includes the finalized turn.
  if (!await confirmAndSettle(ctx, "Clone session", "Cloning and switching now will stop the current operation.")) return;
  const leafId = ctx.sessionManager.getLeafId();
  if (leafId) await preserveOriginalSession(ctx, () => fork(leafId, { position: "at" }));
}

export async function switchSessionOperation(
  ctx: any,
  selectPalette: PaletteSelector,
  providedSessions?: any[],
): Promise<void> {
  const sessions = providedSessions ?? await (async () => {
    const { SessionManager } = await import("@earendil-works/pi-coding-agent");
    return SessionManager.list(ctx.cwd, ctx.sessionManager.getSessionDir());
  })();
  const current = ctx.sessionManager.getSessionFile();
  const items = sessions.map((session: any) => ({
    id: session.path,
    label: `${session.path === current ? "• " : ""}${(session.name || session.firstMessage || "").replace(/\s+/g, " ").trim() || "Unnamed session"}`,
    description: `${session.messageCount} messages · ${relativeTime(session.modified)}`,
    category: "SESSION",
  }));
  const selected = await selectPalette(ctx, items, "Switch session");
  if (selected && selected.id !== current && await confirmIfBusy(ctx, "Switch session", "Switching sessions now will stop the current operation.")) {
    await ctx.switchSession(selected.id);
  }
}

export async function executeSessionSplitOperation(
  ctx: any,
  action: SplitSessionAction,
  selectPalette: PaletteSelector,
): Promise<void> {
  if (action.id === "empty") {
    const newSession = requireCommandMethod(ctx, "newSession");
    if (newSession && await confirmIfBusy(ctx, "New session", "Starting a new session now will stop the current operation.")) {
      await preserveOriginalSession(ctx, () => newSession());
    }
  } else if (action.id === "fork") await forkSession(ctx, selectPalette);
  else if (action.id === "clone") await cloneSession(ctx);
}

export async function navigateSessionTree(
  ctx: any,
  selectPalette: PaletteSelector,
): Promise<void> {
  const navigateTree = requireCommandMethod(ctx, "navigateTree");
  if (!navigateTree) return;
  const items = sessionTreeItems(ctx.sessionManager.getTree());
  const selected = await selectPalette(ctx, items, "Navigate session tree");
  if (selected && selected.id !== ctx.sessionManager.getLeafId() &&
      await confirmAndSettle(ctx, "Navigate session tree", "Moving to another point now will stop the current operation.")) {
    await navigateTree(selected.id);
  }
}
