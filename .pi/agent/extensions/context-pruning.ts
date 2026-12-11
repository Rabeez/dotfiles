import { EVENTS } from "../lib/contracts/events.ts";
const PROTECTED_TURNS = 2;
const PROTECTED_TOOL_TOKENS = 8_000;
const MINIMUM_PRUNABLE_TOKENS = 8_000;
const PROTECTED_TOOLS = new Set(["question", "skill", "subagent", "todo"]);

interface ToolResultMessage {
  role: "toolResult";
  toolName: string;
  toolCallId: string;
  content: unknown;
  isError?: boolean;
}

interface PruneStats {
  messagesPruned: number;
  tokensPruned: number;
}

function estimateTokens(value: unknown): number {
  return Math.ceil(JSON.stringify(value).length / 4);
}

function toolCallDetail(messages: any[], toolCallId: string, before: number): string {
  for (let index = before - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== "assistant") continue;

    const call = message.content?.find?.(
      (block: any) => block.type === "toolCall" && block.id === toolCallId,
    );
    if (!call) return "";

    const args = call.arguments ?? {};
    const key = ["path", "filePath", "command", "pattern", "query"]
      .find((name) => typeof args[name] === "string");
    if (!key) return "";

    const raw = args[key] as string;
    const value = raw.length > 80 ? `${raw.slice(0, 77)}...` : raw;
    return ` | ${key}="${value}"`;
  }
  return "";
}

export function pruneContext(messages: any[]): { messages: any[]; stats: PruneStats } {
  const candidates: Array<{ index: number; tokens: number; message: ToolResultMessage }> = [];
  let protectedTokens = 0;
  let prunableTokens = 0;
  let userTurns = 0;

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === "user") {
      userTurns++;
      continue;
    }
    if (message.role === "compactionSummary") break;
    if (message.role !== "toolResult") continue;

    const toolResult = message as ToolResultMessage;
    if (
      userTurns < PROTECTED_TURNS ||
      toolResult.isError ||
      PROTECTED_TOOLS.has(toolResult.toolName)
    ) {
      continue;
    }

    const tokens = estimateTokens(toolResult.content);
    if (protectedTokens + tokens <= PROTECTED_TOOL_TOKENS) {
      protectedTokens += tokens;
      continue;
    }

    candidates.push({ index, tokens, message: toolResult });
    prunableTokens += tokens;
  }

  if (prunableTokens < MINIMUM_PRUNABLE_TOKENS) {
    return { messages, stats: { messagesPruned: 0, tokensPruned: 0 } };
  }

  const pruned = messages.slice();
  for (const candidate of candidates) {
    const detail = toolCallDetail(messages, candidate.message.toolCallId, candidate.index);
    pruned[candidate.index] = {
      ...candidate.message,
      content: [{
        type: "text",
        text: `[output pruned: ~${candidate.tokens.toLocaleString()} tokens | ${candidate.message.toolName}${detail}]`,
      }],
    };
  }

  return {
    messages: pruned,
    stats: { messagesPruned: candidates.length, tokensPruned: prunableTokens },
  };
}

function pruningEnabled(cwd: string): boolean {
  for (const path of [join(cwd, ".pi", "settings.json"), join(homedir(), ".pi", "agent", "settings.json")]) {
    try {
      const value = JSON.parse(readFileSync(path, "utf8")).contextPruning?.enabled;
      if (typeof value === "boolean") return value;
    } catch {
      // Missing or malformed settings fall through to the enabled default.
    }
  }
  return true;
}

export default function contextPruning(pi: any): void {
  let enabled = true;

  pi.on("session_start", async (_event: any, ctx: any) => {
    enabled = pruningEnabled(ctx.cwd ?? process.cwd());
    ctx.ui?.setStatus?.("context-pruning", undefined);
  });

  pi.on("context", async (event: any, ctx: any) => {
    if (!enabled) return undefined;

    const result = pruneContext(event.messages);
    const status = result.stats.messagesPruned ? `pruned ~${Math.round(result.stats.tokensPruned / 1000)}K` : "";
    pi.events?.emit?.(EVENTS.performance, { statuses: status ? [status] : [], ...result.stats });
    if (result.stats.messagesPruned === 0) return undefined;
    return { messages: result.messages };
  });
}
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
