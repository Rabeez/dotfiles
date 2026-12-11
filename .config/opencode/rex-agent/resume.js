import { resumeReport } from "../../../custom_agent_stuff/lib/rex-protocol.mjs";
export { resumeSequence } from "../../../custom_agent_stuff/lib/rex-protocol.mjs";

/** The terminal client reports the selected conversation, never the server. */
export function setupResume(api, runtime) {
  if (!runtime.token) return;
  let previous;
  const clear = () => runtime.write(resumeReport(runtime.token, runtime.pid, runtime.now()));
  const sync = () => {
    const route = api.ui.router.current();
    const id = route.type === "session" && route.sessionID;
    const session = id && api.data.session.get(id);
    const cwd = session?.location?.directory;
    const next = typeof id === "string" && /^ses_[a-zA-Z0-9_]+$/.test(id)
      && typeof cwd === "string" && cwd.startsWith("/") ? `${id}\0${cwd}` : undefined;
    if (next === previous) return;
    previous = next;
    if (!next) { clear(); return; }
    runtime.write(resumeReport(runtime.token, runtime.pid, runtime.now(), {
      argv: ["opencode", "--session", id], cwd,
    }));
  };
  const stop = api.data.listen(sync);
  const interval = runtime.interval(sync, 250);
  sync();
  return () => { runtime.cancel(interval); stop(); clear(); };
}
