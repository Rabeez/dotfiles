import { runHandoff } from "../../extensions/handoff.ts";
import type { PaletteItem, SplitSessionAction } from "../command-palette/catalog.ts";
import { preserveOriginalSession } from "./preservation.ts";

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
  if (selected) await fork(selected.id, { position: "at" });
}

async function cloneSession(ctx: any): Promise<void> {
  const fork = requireCommandMethod(ctx, "fork");
  if (!fork) return;
  const leafId = ctx.sessionManager.getLeafId();
  if (!leafId) {
    ctx.ui.notify("There is no active conversation to clone", "warning");
    return;
  }
  await fork(leafId, { position: "at" });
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
    label: `${session.path === current ? "• " : ""}${session.name || session.firstMessage || "Unnamed session"}`,
    description: `${session.messageCount} messages · ${relativeTime(session.modified)}`,
    category: "SESSION",
  }));
  const selected = await selectPalette(ctx, items, "Switch session");
  if (selected && selected.id !== current) {
    if (ctx.isIdle?.() === false) {
      ctx.ui.notify("Switching sessions will stop the current response", "warning");
    }
    await ctx.switchSession(selected.id);
  }
}

export async function executeSessionSplitOperation(
  pi: any,
  ctx: any,
  action: SplitSessionAction,
  selectPalette: PaletteSelector,
): Promise<void> {
  await preserveOriginalSession(ctx, async () => {
    if (action.id === "empty") {
      const newSession = requireCommandMethod(ctx, "newSession");
      if (newSession) await newSession();
    } else if (action.id === "fork") await forkSession(ctx, selectPalette);
    else if (action.id === "clone") await cloneSession(ctx);
    else if (action.id === "handoff") {
      if (typeof ctx.newSession === "function") await runHandoff(pi, "", ctx);
      else ctx.ui.notify("newSession is unavailable from this Pi UI context", "error");
    }
  });
}

export async function navigateSessionTree(
  ctx: any,
  selectPalette: PaletteSelector,
): Promise<void> {
  const navigateTree = requireCommandMethod(ctx, "navigateTree");
  if (!navigateTree) return;
  const items = sessionTreeItems(ctx.sessionManager.getTree());
  const selected = await selectPalette(ctx, items, "Navigate session tree");
  if (selected && selected.id !== ctx.sessionManager.getLeafId()) await navigateTree(selected.id);
}
