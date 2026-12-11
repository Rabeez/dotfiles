import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { buildSessionContext, convertToLlm, serializeConversation, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { CancellableLoader, Text } from "@earendil-works/pi-tui";
import { SESSION_ENTRIES } from "../lib/contracts/session-entries.ts";
import { HANDOFF_COMMANDS, HANDOFF_TIMEOUT_MS, handoffAuthorPrompt, handoffKickoff, parseHandoffDraft, persistHandoff, withHandoffSource, type Draft, type HandoffSource } from "../../../custom_agent_stuff/lib/handoff.ts";

async function completeText(ctx: ExtensionCommandContext, systemPrompt: string, content: string, signal: AbortSignal) {
  if (!ctx.model) throw new Error("No model selected");
  signal.throwIfAborted();
  // A provider request, not an agent turn: no tools, extensions, or transcript events.
  const reply = await ctx.modelRegistry.complete(ctx.model, {
    systemPrompt,
    messages: [{ role: "user", content, timestamp: Date.now() }],
  }, { cacheRetention: "none", sessionId: randomUUID(), signal });
  signal.throwIfAborted();
  if (reply.stopReason !== "stop" || reply.content.some(part => part.type === "toolCall")) {
    throw new Error(`Handoff generation did not complete (${reply.stopReason})`);
  }
  return reply.content.filter(part => part.type === "text").map(part => part.text).join("\n");
}

export function registerPrepareHandoff(pi: ExtensionAPI, save = persistHandoff): void {
  let active: AbortController | undefined;
  pi.registerEntryRenderer("handoff-receipt", entry => new Text(String(entry.data), 1, 0));
  pi.on("session_shutdown", () => { active?.abort(new Error("Research session ended during handoff")); });

  for (const { name, description, launch } of HANDOFF_COMMANDS) pi.registerCommand(name, {
    description,
    async handler(args, ctx) {
      if (ctx.mode !== "tui" || !ctx.isIdle() || active) {
        ctx.ui.notify("Prepare Handoff requires an idle Pi conversation", "warning");
        return;
      }
      const parentSession = ctx.sessionManager.getSessionFile();
      const source: HandoffSource = {
        harness: "Pi", sessionId: ctx.sessionManager.getSessionId(),
        sessionFile: parentSession, cutoff: ctx.sessionManager.getLeafId(),
      };
      const research = buildSessionContext(ctx.sessionManager.getEntries(), source.cutoff).messages;
      if (!parentSession || !ctx.model || !research.some(message => message.role === "assistant")) {
        ctx.ui.notify("Prepare Handoff requires a saved research conversation and a model", "warning");
        return;
      }
      const id = randomUUID();
      const lifecycle = active = new AbortController();
      let path: string | undefined;
      let replaced = false;
      const receipt = (path?: string) => `Handoff ${id}${path ? `\n${path}` : ""}`;
      const assertCurrent = () => {
        lifecycle.signal.throwIfAborted();
        if (!ctx.isIdle() || ctx.sessionManager.getSessionId() !== source.sessionId || ctx.sessionManager.getLeafId() !== source.cutoff) {
          throw new Error("Research changed during handoff");
        }
      };
      try {
        const transcript = serializeConversation(convertToLlm(research));
        const evidence = transcript.length <= 100_000 ? transcript :
          `${serializeConversation(convertToLlm(research.filter(message => message.role === "user" || message.role === "compactionSummary"))).slice(-40_000)}\n\n[Recent research transcript]\n${transcript.slice(-60_000)}`;
        const draft = await ctx.ui.custom<Draft | Error>((tui, theme, _keybindings, done) => {
          const loader = new CancellableLoader(tui, text => theme.fg("accent", text), text => theme.fg("muted", text),
            `Preparing handoff ${id} · Esc to cancel`);
          const signal = AbortSignal.any([lifecycle.signal, loader.signal, AbortSignal.timeout(HANDOFF_TIMEOUT_MS)]);
          const guard = () => { signal.throwIfAborted(); assertCurrent(); };
          const run = async () => {
            guard();
            const reply = await completeText(ctx, handoffAuthorPrompt(id, args.trim()), JSON.stringify({ research: evidence }), signal);
            guard();
            return parseHandoffDraft(reply, true);
          };
          void run().then(done, error => done(error instanceof Error ? error : new Error(String(error))));
          return loader;
        });
        if (draft instanceof Error) throw draft;
        assertCurrent();
        if (draft.kind === "blocked") {
          ctx.ui.notify(`${receipt()}\n${draft.question}`, "warning");
          return;
        }
        const markdown = withHandoffSource(draft.markdown, source, id);
        path = await save(markdown, undefined, id);
        assertCurrent();
        // Display and persist a receipt, but do not trigger a source-session turn.
        pi.appendEntry("handoff-receipt", receipt(path));
        if (!launch) return;

        const savedPath = path;
        // The validated brief begins with a level-one heading. Name only the new
        // session, before its kickoff can trigger automatic naming.
        const title = stripVTControlCharacters(markdown.slice(2, markdown.indexOf("\n")))
          .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
          .replace(/\s+#+\s*$/, "").trim();
        const result = await ctx.newSession({
          parentSession,
          setup: async (session) => {
            session.appendSessionInfo(title);
            // The permission guard restores this before the kickoff is submitted.
            session.appendCustomEntry(SESSION_ENTRIES.autoApprove, { enabled: true });
          },
          withSession: async (next) => {
            replaced = true;
            try { await next.sendUserMessage(handoffKickoff(savedPath, source, id)); }
            catch (error) { next.ui.notify(`${receipt(path)}\nCould not submit kickoff: ${String(error)}`, "error"); }
          },
        });
        if (result.cancelled) ctx.ui.notify(`${receipt(path)}\nSession switch cancelled. Brief retained.`, "warning");
      } catch (error) {
        if (!replaced && !lifecycle.signal.aborted) ctx.ui.notify(
          `${receipt(path)}\nHandoff stopped: ${error instanceof Error ? error.message : String(error)}`, "warning",
        );
      } finally {
        active = undefined;
      }
    },
  });
}

export default function prepareHandoff(pi: ExtensionAPI): void {
  registerPrepareHandoff(pi);
}
