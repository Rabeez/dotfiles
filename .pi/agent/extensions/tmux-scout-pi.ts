// Pi event bridge for tmux-scout.
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const hookPath = join(
  homedir(),
  "dotfiles/scripts/integrations/tmux/tmux-scout-pi-hook.js",
);

function runHook(payload: Record<string, unknown>): void {
  if (!process.env.TMUX) return;
  try {
    spawnSync(process.env.TMUX_SCOUT_NODE || "node", [hookPath], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      stdio: ["pipe", "ignore", "ignore"],
      env: process.env,
      timeout: 2000,
    });
  } catch {}
}

function assistantText(messages: any[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    const text = message.content
      .filter((part: any) => part?.type === "text")
      .map((part: any) => part.text)
      .filter(Boolean)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return undefined;
}

interface ScoutSessionContext {
  cwd: string;
  sessionId: string;
  sessionTitle: string | undefined;
}

export function readScoutSessionContext(ctx: any, current: ScoutSessionContext): ScoutSessionContext {
  const rawId = ctx?.sessionManager?.getSessionId?.();
  const getName = ctx?.sessionManager?.getSessionName;
  const rawName = typeof getName === "function" ? getName.call(ctx.sessionManager) : current.sessionTitle;
  return {
    cwd: ctx?.cwd || current.cwd,
    sessionId: typeof rawId === "string" && rawId ? `pi-${rawId}` : current.sessionId,
    sessionTitle: typeof rawName === "string" && rawName.trim() ? rawName.trim() : undefined,
  };
}

export default function tmuxScoutPi(pi: any): void {
  let sessionId = "";
  let cwd = process.cwd();
  let sessionTitle: string | undefined;

  function updateContext(ctx: any): void {
    const current = readScoutSessionContext(ctx, { cwd, sessionId, sessionTitle });
    cwd = current.cwd;
    sessionId = current.sessionId;
    sessionTitle = current.sessionTitle;
  }

  function payload(hookEventName: string, extra: Record<string, unknown> = {}) {
    return {
      hook_event_name: hookEventName,
      session_id: sessionId || `pi-${process.pid}`,
      pid: process.pid,
      cwd,
      session_title: sessionTitle,
      ...extra,
    };
  }

  pi.on("session_start", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("SessionStart", { session_start_source: event?.reason }));
  });

  pi.on("session_info_changed", (event: any, ctx: any) => {
    sessionTitle = event?.name || undefined;
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("SessionInfoChanged"));
  });

  pi.on("before_agent_start", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("UserPromptSubmit", { prompt: event?.prompt }));
  });

  pi.on("tool_execution_start", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("PreToolUse", {
      tool_name: event?.toolName,
      tool_input: event?.args,
    }));
  });

  pi.on("tool_execution_end", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("PostToolUse", { tool_name: event?.toolName }));
  });

  pi.on("ui_prompt_start", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("QuestionAsked", {
      question_text: event?.title || "Pi is waiting for input",
    }));
  });

  pi.on("ui_prompt_end", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("PostToolUse"));
  });

  pi.on("agent_end", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    updateContext(ctx);
    runHook(payload("Stop", {
      last_assistant_message: assistantText(event?.messages || []),
    }));
  });

  pi.on("session_shutdown", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui" || event?.reason === "reload") return;
    updateContext(ctx);
    runHook(payload("SessionEnd"));
  });
}
