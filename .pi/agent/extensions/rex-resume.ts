import { createHash } from "node:crypto";
import { existsSync } from "node:fs";

interface ResumeRuntime {
  token?: string;
  pid: number;
  now(): number;
  exists(path: string): boolean;
  write(sequence: string): void;
}

/** OSC 7577 authenticates the body followed by ":" and the terminal's token. */
export function resumeSequence(body: string, token: string): string {
  const mac = createHash("sha256").update(`${body}:${token}`).digest("hex");
  return `\x1b]7577;${body}:mac=${mac}\x1b\\`;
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
  const base = () => `pid=${runtime.pid}:time=${Math.floor(runtime.now() / 1000)}`;
  const clear = () => runtime.write(resumeSequence(`${base()}:clear=1`, token));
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
    const argv = ["pi", "--session", id].map((arg) => Buffer.from(arg).toString("base64")).join(",");
    const cwd = Buffer.from(ctx.cwd).toString("base64");
    runtime.write(resumeSequence(`${base()}:argv=${argv}:cwd=${cwd}`, token));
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
