import { createHash } from "node:crypto";

export function resumeSequence(body, token) {
  const mac = createHash("sha256").update(`${body}:${token}`).digest("hex");
  return `\x1b]7577;${body}:mac=${mac}\x1b\\`;
}

/** The terminal client reports the selected conversation, never the server. */
export function setupResume(api, runtime) {
  if (!runtime.token) return;
  let previous;
  const base = () => `pid=${runtime.pid}:time=${Math.floor(runtime.now() / 1000)}`;
  const clear = () => runtime.write(resumeSequence(`${base()}:clear=1`, runtime.token));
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
    const argv = ["opencode", "--session", id].map((s) => Buffer.from(s).toString("base64")).join(",");
    runtime.write(resumeSequence(`${base()}:argv=${argv}:cwd=${Buffer.from(cwd).toString("base64")}`, runtime.token));
  };
  const stop = api.data.listen(sync);
  const interval = runtime.interval(sync, 250);
  sync();
  return () => { runtime.cancel(interval); stop(); clear(); };
}
