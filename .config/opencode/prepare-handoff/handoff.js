import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { pathToFileURL } from "node:url";
import { HANDOFF_COMMANDS, HANDOFF_TIMEOUT_MS, handoffAuthorPrompt, handoffKickoff, parseHandoffDraft, persistHandoff, withHandoffSource } from "../../../custom_agent_stuff/lib/handoff.ts";

const errorText = (error) => error instanceof Error ? error.message : String(error);

export function setupHandoff(api, save = persistHandoff, localHostname = hostname()) {
  let activeRun;
  let disposed = false;
  const toast = (message, variant) => api.ui.toast.show({ title: "Prepare Handoff", message, variant });
  const current = () => api.ui.router.current();
  const context = (sessionID) => api.client.session.context({ sessionID });

  async function run(focus, launch) {
    const route = current();
    const sessionID = route.type === "session" ? route.sessionID : undefined;
    if (!sessionID || activeRun || api.data.session.status(sessionID) !== "idle") {
      toast("Open an idle research conversation first.", "warning");
      return;
    }
    const id = randomUUID();
    const controller = activeRun = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(HANDOFF_TIMEOUT_MS)]);
    let path, targetID;
    const receipt = (file) => `Handoff ${id}${file ? `\n${file}` : ""}`;
    try {
      const info = await api.client.server.info();
      // The artifact is written by the TUI. A remote server cannot safely be
      // assumed to see that path. Require the server process to be local.
      if (info.hostname !== localHostname || !Number.isSafeInteger(info.pid) || info.pid < 1) {
        throw new Error("Handoff requires a local OpenCode server with access to the same files");
      }
      try { process.kill(info.pid, 0); }
      catch { throw new Error("Cannot confirm the OpenCode server is a local process"); }
      const source = await api.client.session.get({ sessionID });
      const research = await context(sessionID);
      if (!research.some((message) => message.type === "assistant") || !source.model || !source.location?.directory) {
        throw new Error("Prepare Handoff requires a saved research conversation and a selected model");
      }
      const assertCurrent = () => {
        signal.throwIfAborted();
        const active = current();
        if (disposed || active.type !== "session" || active.sessionID !== sessionID || api.data.session.status(sessionID) !== "idle") {
          throw new Error("Research is no longer the active idle conversation");
        }
      };
      const origin = { harness: "OpenCode", sessionId: sessionID, cutoff: research.at(-1)?.id };
      const userRequests = research.filter((message) => message.type === "user").map((message) => message.text).join("\n\n").slice(-40_000);
      const checkHistory = async () => {
        assertCurrent();
        if ((await context(sessionID)).at(-1)?.id !== origin.cutoff) throw new Error("Research changed during handoff");
        assertCurrent();
      };
      const generate = async (prompt, data) => {
        await checkHistory();
        // Session-context completion resolves the existing provider without a chat turn.
        const answer = await api.client.session.generate({ sessionID, prompt: `${prompt}\n\n${JSON.stringify(data)}` }, { signal });
        await checkHistory();
        if (typeof answer?.text !== "string") throw new Error("OpenCode did not return generated text");
        return answer.text;
      };
      const evidence = { researchCutoff: origin.cutoff, originalUserRequests: userRequests };
      toast(`Preparing handoff ${id}`, "info");
      const goal = typeof focus === "string" ? focus.trim() : "";
      const draft = parseHandoffDraft(await generate(handoffAuthorPrompt(id, goal), evidence), true);
      if (draft.kind === "blocked") throw new Error(draft.question);
      path = await save(withHandoffSource(draft.markdown, origin, id), undefined, id);
      await checkHistory();
      toast(receipt(path), "success");
      if (!launch) return;

      const target = await api.client.session.create({ location: { directory: source.location.directory }, model: source.model });
      if (!target?.id || target.id === sessionID) throw new Error("OpenCode did not return a fresh session");
      targetID = target.id;
      await checkHistory();
      api.ui.router.navigate({ type: "session", sessionID: targetID });
      const submitted = await api.data.session.prompt({ sessionID: targetID, text: handoffKickoff(path, origin, id),
        files: [{ uri: pathToFileURL(path).href, name: "brief.md" }], delivery: "queue" });
      if (!submitted?.id || submitted.sessionID !== targetID) throw new Error("OpenCode did not acknowledge the kickoff; check the target before retrying");
    } catch (error) {
      if (!disposed) toast(`${receipt(path)}\nHandoff stopped: ${errorText(error)}${targetID ? `\nTarget: ${targetID}` : ""}`, "error");
    } finally {
      activeRun = undefined;
    }
  }

  api.keymap.layer(() => ({
    mode: "global",
    commands: HANDOFF_COMMANDS.map(({ name, title, launch }) => ({
      id: `dotfiles.${name}`, title, category: "Session", palette: true,
      slash: { name }, run: (focus) => run(focus, launch),
    })),
  }));
  return () => { disposed = true; activeRun?.abort(); };
}
