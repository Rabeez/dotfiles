import { existsSync } from "node:fs";
import { resumeReport } from "../../../custom_agent_stuff/lib/rex-protocol.mjs";
export { resumeSequence } from "../../../custom_agent_stuff/lib/rex-protocol.mjs";

interface ResumeRuntime {
  token?: string;
  pid: number;
  now(): number;
  exists(path: string): boolean;
  write(sequence: string): void;
}

// Keep the token in process memory across /reload, never in subprocess envs.
const tokenKey = Symbol.for("dotfiles.pi.osc7577-token");
function takeToken(): string | undefined {
  const memory = globalThis as typeof globalThis & { [tokenKey]?: string };
  const token = process.env.OSC7577_TOKEN;
  delete process.env.OSC7577_TOKEN;
  if (token) memory[tokenKey] = token;
  return memory[tokenKey];
}

export function registerRexResume(pi: any, runtime: ResumeRuntime): void {
  if (!runtime.token) return;
  const token = runtime.token;
  const clear = () => runtime.write(resumeReport(token, runtime.pid, runtime.now()));
  const report = (_event: unknown, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    const id = ctx.sessionManager?.getSessionId?.();
    const file = ctx.sessionManager?.getSessionFile?.();
    // In-memory and not-yet-persisted sessions must never be auto-resumed.
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
      || typeof file !== "string" || !runtime.exists(file)) {
      clear();
      return;
    }
    runtime.write(resumeReport(token, runtime.pid, runtime.now(), {
      argv: ["pi", "--session", id], cwd: ctx.cwd,
    }));
  };
  pi.on("session_start", report);
  pi.on("session_info_changed", report);
  pi.on("turn_end", report);
  pi.on("agent_settled", report);
  pi.on("session_shutdown", (event: any, ctx: any) => {
    if (ctx?.mode === "tui" && event?.reason !== "reload") clear();
  });
}

export default function rexResume(pi: any): void {
  registerRexResume(pi, {
    token: takeToken(),
    pid: process.pid,
    now: Date.now,
    exists: existsSync,
    write: (sequence) => { process.stdout.write(sequence); },
  });
}
