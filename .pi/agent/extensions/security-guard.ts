import { basename, normalize } from "node:path";
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { detailScroll, lineWindow, promptFrame, promptOverlay, promptText } from "../lib/prompt-layout.ts";
import { confirmIfBusy } from "../lib/command-palette/busy.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import { SESSION_ENTRIES, latestCustomEntry } from "../lib/contracts/session-entries.ts";

const PATH_TOOLS = new Set(["read", "write", "edit", "grep", "find", "ls"]);

function isSensitivePath(path: string): boolean {
  const normalized = normalize(path).replaceAll("\\", "/");
  const name = basename(normalized);
  return normalized.split("/").includes("Secrets") ||
    name === ".env" ||
    name.startsWith(".env.") ||
    name === "auth.json" ||
    name === "mcp-auth.json";
}

function isSensitivePathPattern(pattern: string): boolean {
  const normalized = pattern.replaceAll("\\", "/");
  if (/(?:^|\/)Secrets(?:\/|$)/.test(normalized) ||
    /(?:^|\/)\.env(?:[.*?]|$)/.test(normalized) ||
    /(?:^|\/)(?:auth\.json|mcp-auth\.json)(?:$|[?*])/.test(normalized)) return true;
  if (!/(?:Secret|\.en|auth|mcp)/.test(normalized.replace(/[?*]/g, ""))) return false;

  const expression = new RegExp(`^${normalized
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replaceAll("**", "\0")
    .replaceAll("*", "[^/]*")
    .replaceAll("\0", ".*")
    .replaceAll("?", "[^/]")}$`);
  return ["Secrets/token", ".env", ".env.local", "auth.json", "mcp-auth.json"]
    .some((candidate) => expression.test(candidate));
}

function patchPaths(patch: string): string[] {
  return patch.split("\n").flatMap((line) => {
    const match = /^\*\*\* (?:Add|Update|Delete) File: (.+?)(?:\s+-.*)?$/.exec(line)
      ?? /^\*\*\* Move to: (.+)$/.exec(line);
    return match?.[1] ? [match[1]] : [];
  });
}

export function sensitivePathsForTool(toolName: string, input: unknown): string[] {
  if (!input || typeof input !== "object") return [];
  const args = input as Record<string, unknown>;
  if (PATH_TOOLS.has(toolName)) {
    const path = [args.path, args.filePath, args.file_path, args.file].find((value) => typeof value === "string");
    const candidates = typeof path === "string" && isSensitivePath(path) ? [path] : [];
    const patternKeys = toolName === "grep" ? ["glob", "include"] : toolName === "find" ? ["pattern"] : [];
    for (const key of patternKeys) {
      const pattern = args[key];
      if (typeof pattern === "string" && isSensitivePathPattern(pattern)) candidates.push(pattern);
    }
    return candidates;
  }
  if (toolName === "apply_patch" && typeof args.patchText === "string") {
    return patchPaths(args.patchText).filter(isSensitivePath);
  }
  return [];
}

export function destructiveCommandReason(command: string): string | undefined {
  if (/\bsudo(?:\s|$)/.test(command)) return "elevated command";
  if (/\brm\b(?=[^\n;&|]*\s(?:-[^\s]*[rR][^\s]*|--recursive)(?:\s|$))/.test(command)) return "recursive removal";
  if (/\bgit\s+reset\s+--hard(?:\s|$)/.test(command)) return "hard Git reset";
  if (/\bgit\s+clean\b(?=[^\n;&|]*\s(?:-[^\s]*f[^\s]*|--force)(?:\s|$))/.test(command)) return "forced Git clean";
  if (/\bgit\s+checkout\s+--(?:\s|$)/.test(command)) return "discarding worktree changes";
  if (/\bgit\s+restore\b/.test(command) && (
    /\s--worktree(?:\s|$)/.test(command) || !/\s--staged(?:\s|$)/.test(command)
  )) return "discarding worktree changes";
  if (/\b(?:chmod|chown)\b(?=[^\n;&|]*\s(?:-[^\s]*R[^\s]*|--recursive)(?:\s|$))/.test(command)) {
    return "recursive permission change";
  }
  const mentionsSensitivePath = command.split(/\s+/)
    .map((token) => token.replace(/^["']|["',;]$/g, ""))
    .some(isSensitivePath);
  if (mentionsSensitivePath) {
    return "credential path access";
  }
  return undefined;
}

export function autoApproveFromEntries(entries: unknown): boolean {
  if (!Array.isArray(entries)) return false;
  return latestCustomEntry<{ enabled?: boolean }>(entries, SESSION_ENTRIES.autoApprove)?.enabled === true;
}

function confirmProtectedAction(ui: ExtensionUIContext, reason: string, detail: string) {
  const title = "Approve protected action?";
  const text = promptText(detail);
  return ui.custom<boolean>((tui, theme, keys, done) => {
    let approve = false;
    let top = 0;
    let maxTop = 0;
    let rows = 0;
    let canDisplayApproval = false;
    let wrappedWidth = 0;
    let wrapped: string[] = [];
    return {
      invalidate() {},
      render(width) {
        const frame = promptFrame(width, tui.terminal.rows, 2, (line) => theme.fg("warning", line));
        rows = frame.bodyRows;
        canDisplayApproval = rows > 0 && frame.innerWidth >= 12;
        if (!canDisplayApproval) approve = false;
        if (wrappedWidth !== frame.innerWidth) {
          wrappedWidth = frame.innerWidth;
          wrapped = wrapTextWithAnsi(text, frame.innerWidth);
        }
        const view = lineWindow(wrapped, rows, top);
        top = view.top;
        maxTop = view.maxTop;
        const deny = approve ? "Deny" : theme.fg("accent", "[Deny]");
        const allow = approve ? theme.fg("accent", "[Allow once]") : "Allow once";
        const actions = !canDisplayApproval ? deny : frame.innerWidth < 20
          ? (approve ? allow : deny) : `${deny}  ${allow}`;
        return frame.render(theme.fg("warning", `${reason} · ${view.position}`), view.lines, [
          actions,
          theme.fg("dim", "←→ choose · Enter select · Esc deny · ↑↓/PgUp/PgDn scroll"),
        ]);
      },
      handleMouse(event) {
        if (event.type !== "wheel") return;
        const next = Math.max(0, Math.min(maxTop, top + (event.wheelDelta ?? 0)));
        const changed = next !== top;
        top = next;
        return { handled: true, render: changed };
      },
      handleInput(data) {
        if (matchesKey(data, Key.escape) || keys.matches(data, "tui.select.cancel")) return done(false);
        if (keys.matches(data, "tui.select.confirm")) return done(approve && canDisplayApproval);
        const delta = detailScroll(data, rows)
          ?? (keys.matches(data, "tui.select.up") ? -1 : keys.matches(data, "tui.select.down") ? 1 : undefined);
        if (delta !== undefined) top = Number.isFinite(delta) ? top + delta : delta;
        else if (matchesKey(data, Key.left)) approve = false;
        else if (matchesKey(data, Key.right)) approve = canDisplayApproval;
        else return;
        tui.requestRender();
      },
    };
  }, { overlay: true, overlayOptions: promptOverlay, blocked: { kind: "permission", message: title } });
}

export default function securityGuard(pi: any): void {
  let autoApprove = false;
  let activeCtx: any = null;

  const publish = (ctx: any) => {
    ctx?.ui?.setStatus?.("auto-approve", autoApprove ? "AUTO-APPROVE" : undefined);
    pi.events?.emit?.(EVENTS.autoApprove, { enabled: autoApprove, ctx });
  };

  const setAutoApprove = (enabled: boolean, ctx: any, notify = true) => {
    autoApprove = enabled;
    pi.appendEntry?.(SESSION_ENTRIES.autoApprove, { enabled });
    publish(ctx);
    if (notify) {
      ctx?.ui?.notify?.(
        enabled ? "Auto-approve enabled for this session" : "Auto-approve disabled",
        enabled ? "warning" : "info",
      );
    }
  };

  pi.registerCommand?.("auto-approve", {
    description: "Toggle protected-action approval prompts for this session",
    handler: async (args: string, ctx: any) => {
      const command = args?.trim().toLowerCase();
      if (!command || command === "toggle") setAutoApprove(!autoApprove, ctx);
      else if (command === "on") setAutoApprove(true, ctx);
      else if (command === "off") setAutoApprove(false, ctx);
      else if (command === "status") ctx.ui.notify(`Auto-approve: ${autoApprove ? "on" : "off"}`, "info");
      else ctx.ui.notify("Usage: /auto-approve [on|off|toggle|status]", "warning");
    },
  });

  pi.events?.on?.(EVENTS.autoApproveToggle, async (event: any) => {
    const ctx = event?.ctx ?? activeCtx;
    const next = !autoApprove;
    if (next && ctx && !await confirmIfBusy(ctx, "Turn on auto-approve", "The current response may run protected actions without asking first.")) return;
    if (autoApprove !== next) setAutoApprove(next, ctx);
  });

  pi.on("session_start", (_event: any, ctx: any) => {
    activeCtx = ctx;
    const entries = ctx.sessionManager?.getBranch?.() ?? ctx.sessionManager?.getEntries?.() ?? [];
    autoApprove = autoApproveFromEntries(entries);
    publish(ctx);
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    const paths = sensitivePathsForTool(String(event?.toolName ?? ""), event?.input);
    const command = event?.toolName === "bash" && typeof event?.input?.command === "string"
      ? event.input.command
      : "";
    const reason = paths.length > 0 ? "credential path access" : destructiveCommandReason(command);
    if (!reason) return;
    if (autoApprove) return;

    const detail = paths.length > 0 ? paths.join("\n") : command;
    if (!ctx?.hasUI) return { block: true, reason: `Approval required for ${reason}` };
    let approved = false;
    try {
      approved = ctx.mode === "tui"
        ? await confirmProtectedAction(ctx.ui, reason, detail)
        : await ctx.ui.confirm("Approve protected action?", `${reason}\n\n${detail}`);
    } catch {
      return { block: true, reason: `Could not display approval for ${reason}` };
    }
    if (approved !== true) return { block: true, reason: `Blocked ${reason}` };
  });

  pi.on("session_shutdown", () => { activeCtx = null; });
}
