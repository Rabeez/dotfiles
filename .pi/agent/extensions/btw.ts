import { UI_COLORS, UI_BACKGROUNDS } from "../lib/visual-polish/colors.ts";
import { randomUUID } from "node:crypto";

import {
  BorderedLoader,
  convertToLlm,
  getMarkdownTheme,
} from "@earendil-works/pi-coding-agent";
import { Box, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import { EVENTS } from "../lib/contracts/events.ts";
import { SESSION_ENTRIES } from "../lib/contracts/session-entries.ts";

const ENTRY_TYPE = SESSION_ENTRIES.btw;
const SIDE_QUESTION_INSTRUCTION = `You are answering a side question about the current conversation.
Answer only the final side question. Use the conversation as context, but do not continue the main task, call tools, or propose unrelated work. Keep the answer concise unless the question requires detail.`;

export interface BtwEntryData {
  question: string;
  answer: string;
  model: string;
  timestamp: number;
}

export function buildBtwContext(ctx: any, question: string): any {
  const messages = convertToLlm(ctx.sessionManager.buildSessionContext().messages);
  return {
    systemPrompt: `${ctx.getSystemPrompt()}\n\n${SIDE_QUESTION_INSTRUCTION}`,
    messages: [
      ...messages,
      {
        role: "user",
        content: [{ type: "text", text: question }],
        timestamp: Date.now(),
      },
    ],
  };
}

export async function completeBtw(ctx: any, question: string, signal?: AbortSignal): Promise<string | undefined> {
  const response = await ctx.modelRegistry.complete(
    ctx.model,
    buildBtwContext(ctx, question),
    {
      signal,
      cacheRetention: "none",
      sessionId: randomUUID(),
    },
  );
  if (response.stopReason === "aborted") return undefined;

  const answer = response.content
    .filter((part: any) => part.type === "text")
    .map((part: any) => part.text)
    .join("\n")
    .trim();
  return answer || undefined;
}

export function renderBtwEntry(entry: any, options: any, theme: any): any {
  const data = entry.data as BtwEntryData | undefined;
  if (!data?.question || !data.answer) return undefined;

  const header = theme.bold(theme.fg(UI_COLORS.warning, "BTW / SIDE QUESTION"));
  const details = options.expanded
    ? theme.fg(UI_COLORS.subtle, `${data.model} / ${new Date(data.timestamp).toLocaleString()}`)
    : undefined;
  const box = new Box(1, 1, (text) => theme.bg(UI_BACKGROUNDS.panel, text));
  const markdownTheme = getMarkdownTheme();
  box.addChild(new Text(header, 0, 0));
  box.addChild(new Spacer(1));
  box.addChild(new Text(theme.bold(theme.fg(UI_COLORS.primary, "QUESTION")), 0, 0));
  box.addChild(new Markdown(data.question, 0, 0, markdownTheme, { color: (text) => theme.fg(UI_COLORS.text, text) }));
  box.addChild(new Spacer(1));
  box.addChild(new Text(theme.bold(theme.fg(UI_COLORS.success, "ANSWER")), 0, 0));
  box.addChild(new Markdown(data.answer, 0, 0, markdownTheme, { color: (text) => theme.fg(UI_COLORS.text, text) }));
  if (details) {
    box.addChild(new Spacer(1));
    box.addChild(new Text(details, 0, 0));
  }
  return box;
}

export async function runBtw(pi: any, args: string, ctx: any): Promise<void> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("btw requires interactive mode", "error");
    return;
  }
  if (!ctx.isIdle()) {
    ctx.ui.notify("Wait for the current response before asking a side question", "warning");
    return;
  }
  if (!ctx.model) {
    ctx.ui.notify("No model selected", "error");
    return;
  }

  const question = args.trim() || (await ctx.ui.input("BTW side question", "Ask without changing the main conversation"))?.trim();
  if (!question) return;

  let failure: Error | undefined;
  const answer = await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: any) => {
    const loader = new BorderedLoader(tui, theme, `Answering side question with ${ctx.model.id}...`);
    loader.onAbort = () => done(undefined);
    completeBtw(ctx, question, loader.signal)
      .then(done)
      .catch((error) => {
        failure = error instanceof Error ? error : new Error(String(error));
        done(undefined);
      });
    return loader;
  }) as string | undefined;

  if (failure) {
    ctx.ui.notify(`Side question failed: ${failure.message}`, "error");
    return;
  }
  if (!answer) {
    ctx.ui.notify("Side question cancelled", "info");
    return;
  }

  pi.appendEntry(ENTRY_TYPE, {
    question,
    answer,
    model: ctx.model.id,
    timestamp: Date.now(),
  } satisfies BtwEntryData);
}

export default function btwExtension(pi: any): void {
  pi.registerEntryRenderer(ENTRY_TYPE, renderBtwEntry);

  pi.registerCommand("btw", {
    description: "Ask a side question without changing the main conversation",
    handler: async (args: string, ctx: any) => runBtw(pi, args, ctx),
  });

  pi.events?.on?.(EVENTS.btwOpen, (event: any) => runBtw(pi, "", event?.ctx));
}
