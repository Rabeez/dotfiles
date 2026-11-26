import { randomUUID } from "node:crypto";

const TITLE_TIMEOUT_MS = 20_000;
const MAX_TITLE_LENGTH = 100;
const TITLE_SYSTEM_PROMPT = `Create a concise title for an AI coding-assistant session from the supplied first user message.
Return only the title on one line in plain natural language. Do not use quotes, prefixes, explanations, Markdown, code, or terminal control characters.
Use the language of the message and aim for about six words.`;

const CONTROL_SEQUENCES = /(?:\u001b\][^\u0007]*(?:\u0007|$)|\u001b\[[0-?]*[ -/]*[@-~]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f])/gu;

export function normalizeSessionTitle(value: string): string | undefined {
  const title = value
    .replace(CONTROL_SEQUENCES, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'`\[(]+|["'`\]).!?]+$/g, "")
    .trim()
    .replace(/[.!?]+$/g, "")
    .trim();
  if (!title) return undefined;
  return [...title].slice(0, MAX_TITLE_LENGTH).join("").trimEnd() || undefined;
}

export function fallbackSessionTitle(prompt: string): string | undefined {
  return normalizeSessionTitle(prompt.split(/\s+/).filter(Boolean).slice(0, 8).join(" "));
}

export async function generateSessionTitle(ctx: any, prompt: string, signal?: AbortSignal): Promise<string | undefined> {
  const response = await ctx.modelRegistry.complete(
    ctx.model,
    {
      messages: [
        { role: "system", content: [{ type: "text", text: TITLE_SYSTEM_PROMPT }], timestamp: Date.now() },
        {
          role: "user",
          content: [{ type: "text", text: `Generate the session title from this JSON string:\n${JSON.stringify(prompt)}` }],
          timestamp: Date.now(),
        },
      ],
    },
    {
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(TITLE_TIMEOUT_MS)]),
      cacheRetention: "none",
      maxTokens: 128,
      sessionId: randomUUID(),
    },
  );
  if (response.stopReason !== "stop") return undefined;
  return normalizeSessionTitle(response.content
    .filter((part: any) => part.type === "text")
    .map((part: any) => part.text)
    .join("\n"));
}

function firstUserMessage(ctx: any): string | undefined {
  for (const entry of ctx.sessionManager.getBranch()) {
    const message = entry?.type === "message" ? entry.message : undefined;
    if (message?.role !== "user") continue;
    const text = Array.isArray(message.content)
      ? message.content.filter((part: any) => part?.type === "text").map((part: any) => part.text).join("\n")
      : String(message.content ?? "");
    if (text.trim()) return text.trim();
  }
  return undefined;
}

export default function sessionName(pi: any): void {
  let generation = 0;
  let inFlight = false;
  let manuallyLocked = false;
  let inheritedTitle = false;
  let lastAutoName: string | undefined;
  let controller: AbortController | undefined;

  pi.on("session_start", () => {
    generation += 1;
    controller?.abort();
    controller = undefined;
    inFlight = false;
    manuallyLocked = false;
    lastAutoName = undefined;
    inheritedTitle = Boolean(pi.getSessionName());
  });

  pi.on("session_info_changed", (event: any) => {
    if (event?.name !== lastAutoName) manuallyLocked = true;
  });

  pi.on("before_agent_start", (event: any, ctx: any) => {
    const prompt = String(event?.prompt ?? "").trim();
    if (!prompt || !ctx.model || inheritedTitle || manuallyLocked || inFlight || pi.getSessionName()) return;

    const activeGeneration = generation;
    const baselineName = pi.getSessionName();
    controller = new AbortController();
    inFlight = true;

    void generateSessionTitle(ctx, prompt, controller.signal)
      .catch(() => undefined)
      .then((generated) => generated ?? fallbackSessionTitle(prompt))
      .then((title) => {
        if (!title || activeGeneration !== generation || manuallyLocked || pi.getSessionName() !== baselineName) return;
        lastAutoName = title;
        pi.setSessionName(title);
      })
      .finally(() => {
        if (activeGeneration === generation) inFlight = false;
      });
  });

  pi.on("session_shutdown", () => {
    generation += 1;
    controller?.abort();
    controller = undefined;
    inFlight = false;
  });

  pi.registerCommand("rename", {
    description: "Rename this session, or generate a name from its first message",
    handler: async (args: string, ctx: any) => {
      manuallyLocked = true;
      const explicit = normalizeSessionTitle(args);
      if (args.trim()) {
        if (!explicit) {
          ctx.ui.notify("Invalid session name", "warning");
          return;
        }
        lastAutoName = explicit;
        pi.setSessionName(explicit);
        return;
      }

      const prompt = firstUserMessage(ctx);
      if (!prompt || !ctx.model) {
        ctx.ui.notify("No user message available to name this session", "warning");
        return;
      }
      const generated = await generateSessionTitle(ctx, prompt, ctx.signal).catch(() => undefined);
      const title = generated ?? fallbackSessionTitle(prompt);
      if (!title) return;
      lastAutoName = title;
      pi.setSessionName(title);
    },
  });
}
