import { randomUUID } from "node:crypto";

import {
  BorderedLoader,
  convertToLlm,
  serializeConversation,
} from "@earendil-works/pi-coding-agent";

const SYSTEM_PROMPT = `You are a context transfer assistant. Given a conversation history and the user's goal for a new thread, generate a focused prompt that:

1. Summarizes relevant context, decisions, approaches, and findings
2. Lists relevant files that were discussed or modified
3. Clearly states the next task based on the user's goal
4. Is concise and self-contained so the new thread can proceed without the old conversation

Return only the prompt, without a preamble.`;

export function getHandoffMessages(sessionManager: any): any[] {
  const context = sessionManager.buildSessionContext();
  return Array.isArray(context?.messages) ? context.messages : [];
}

export function buildHandoffRequest(messages: any[], goal: string): any {
  const conversation = serializeConversation(convertToLlm(messages));
  return {
    systemPrompt: SYSTEM_PROMPT,
    messages: [{
      role: "user",
      content: [{
        type: "text",
        text: `## Conversation History\n\n${conversation}\n\n## User's Goal for New Thread\n\n${goal}`,
      }],
      timestamp: Date.now(),
    }],
  };
}

export async function completeHandoff(
  ctx: any,
  messages: any[],
  goal: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const response = await ctx.modelRegistry.complete(
    ctx.model,
    buildHandoffRequest(messages, goal),
    { signal, cacheRetention: "none", sessionId: randomUUID() },
  );
  if (response.stopReason === "aborted") return undefined;
  return response.content
    .filter((part: any) => part.type === "text")
    .map((part: any) => part.text)
    .join("\n")
    .trim() || undefined;
}

export async function runHandoff(pi: any, args: string, ctx: any): Promise<void> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("handoff requires interactive mode", "error");
    return;
  }
  if (!ctx.model) {
    ctx.ui.notify("No model selected", "error");
    return;
  }

  const goal = args.trim() || (await ctx.ui.input("Handoff goal", "What should the new session accomplish?"))?.trim();
  if (!goal) return;

  const messages = getHandoffMessages(ctx.sessionManager);
  if (messages.length === 0) {
    ctx.ui.notify("No conversation to hand off", "error");
    return;
  }

  let failure: Error | undefined;
  const prompt = await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: any) => {
    const loader = new BorderedLoader(tui, theme, "Generating handoff prompt...");
    loader.onAbort = () => done(undefined);
    completeHandoff(ctx, messages, goal, loader.signal)
      .then(done)
      .catch((error) => {
        failure = error instanceof Error ? error : new Error(String(error));
        done(undefined);
      });
    return loader;
  }) as string | undefined;

  if (failure) {
    ctx.ui.notify(`Handoff generation failed: ${failure.message}`, "error");
    return;
  }
  if (!prompt) {
    ctx.ui.notify("Handoff cancelled", "info");
    return;
  }

  const editedPrompt = await ctx.ui.editor("Edit handoff prompt", prompt);
  if (editedPrompt === undefined) {
    ctx.ui.notify("Handoff cancelled", "info");
    return;
  }

  const parentSession = ctx.sessionManager.getSessionFile();
  const result = await ctx.newSession({
    parentSession,
    withSession: async (replacementCtx: any) => {
      replacementCtx.ui.setEditorText(editedPrompt);
      replacementCtx.ui.notify("Handoff ready. Submit when ready.", "info");
    },
  });
  if (result.cancelled) ctx.ui.notify("New session cancelled", "info");
}

export default function handoffExtension(pi: any): void {
  pi.registerCommand("handoff", {
    description: "Transfer context to a new focused session",
    handler: async (args: string, ctx: any) => runHandoff(pi, args, ctx),
  });
}
