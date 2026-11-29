import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { EVENTS } from "../lib/contracts/events.ts";

export type NotificationEvent = "complete" | "error" | "permission" | "plan_exit" | "question";

interface NotificationRuntime {
  isFocused(): boolean;
  send(event: NotificationEvent, title: string, message: string): void;
  managedByRex?(): boolean;
  testRex?(): void;
}

const MAC_TERMINALS = new Set([
  "terminal",
  "iterm2",
  "ghostty",
  "wezterm-gui",
  "alacritty",
  "kitty",
  "hyper",
  "warp",
  "tabby",
  "cursor",
  "visual studio code",
  "code",
  "code insiders",
  "zed",
  "rio",
]);

const EVENT_MESSAGES: Record<NotificationEvent, string> = {
  complete: "Session has finished",
  error: "Session encountered an error",
  permission: "Session needs permission",
  plan_exit: "Plan ready for review",
  question: "Session has a question",
};

const FALLBACK_SOUNDS: Record<NotificationEvent, string> = {
  complete: "Glass",
  error: "Basso",
  permission: "Glass",
  plan_exit: "Glass",
  question: "Glass",
};

function exec(command: string, args: string[], env?: NodeJS.ProcessEnv): string | undefined {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 750,
    }).trim() || undefined;
  } catch {
    return undefined;
  }
}

export function normalizeMacAppName(value: string): string {
  return value.trim().toLowerCase().replace(/\.app$/i, "").replace(/\s+/g, " ");
}

export function expectedMacTerminalApps(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const term = normalizeMacAppName(env.TERM_PROGRAM || "");
  if (env.TMUX && (!term || term === "tmux" || term === "screen")) return new Set(MAC_TERMINALS);
  if (term === "apple_terminal") return new Set(["terminal"]);
  if (term === "iterm") return new Set(["iterm2"]);
  if (term === "vscode") return new Set(["visual studio code", "code", "code insiders"]);
  if (term === "warpterminal") return new Set(["warp"]);
  if (term === "wezterm") return new Set(["wezterm-gui"]);
  return term ? new Set([term]) : new Set(MAC_TERMINALS);
}

export function isTmuxPaneFocused(pane: string | undefined, probe: string | undefined): boolean {
  if (!pane || !probe) return false;
  const [attached, windowActive, paneActive] = probe.split(/\s+/);
  return Number(attached) > 0 && windowActive === "1" && paneActive === "1";
}

export function isHerdrPaneFocused(env: NodeJS.ProcessEnv, probe: string | undefined): boolean {
  if (
    env.HERDR_ENV !== "1" ||
    !env.HERDR_SOCKET_PATH ||
    !env.HERDR_WORKSPACE_ID ||
    !env.HERDR_TAB_ID ||
    !env.HERDR_PANE_ID ||
    !probe
  ) {
    return false;
  }

  try {
    const response = JSON.parse(probe);
    const result = response?.result;
    const snapshot = result?.snapshot;
    return (
      result?.type === "session_snapshot" &&
      snapshot?.focused_workspace_id === env.HERDR_WORKSPACE_ID &&
      snapshot?.focused_tab_id === env.HERDR_TAB_ID &&
      snapshot?.focused_pane_id === env.HERDR_PANE_ID
    );
  } catch {
    return false;
  }
}

export function focusState(
  frontmostApp: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  tmuxProbe?: string,
  herdrProbe?: string,
): boolean {
  if (!frontmostApp || !expectedMacTerminalApps(env).has(normalizeMacAppName(frontmostApp))) return false;
  if (env.HERDR_ENV === "1") return isHerdrPaneFocused(env, herdrProbe);
  if (!env.TMUX) return true;
  return isTmuxPaneFocused(env.TMUX_PANE, tmuxProbe);
}

export function isTerminalFocused(env: NodeJS.ProcessEnv = process.env): boolean {
  if (process.platform !== "darwin") return false;
  const frontmost = exec("/usr/bin/osascript", [
    "-e",
    'tell application "System Events" to return name of first application process whose frontmost is true',
  ]);
  const tmuxProbe = env.TMUX
    ? exec("tmux", [
        "display-message",
        "-t",
        env.TMUX_PANE || "",
        "-p",
        "#{session_attached} #{window_active} #{pane_active}",
      ])
    : undefined;
  const herdrProbe =
    env.HERDR_ENV === "1" &&
    env.HERDR_SOCKET_PATH &&
    env.HERDR_WORKSPACE_ID &&
    env.HERDR_TAB_ID &&
    env.HERDR_PANE_ID
      ? exec("herdr", ["api", "snapshot"], { ...process.env, HERDR_SOCKET_PATH: env.HERDR_SOCKET_PATH })
      : undefined;
  return focusState(frontmost, env, tmuxProbe, herdrProbe);
}

function escapeAppleScript(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function openCodeSound(event: NotificationEvent): string | undefined {
  const path = join(
    homedir(),
    ".cache/opencode/packages/@mohak34/opencode-notifier@latest/node_modules/@mohak34/opencode-notifier/sounds",
    `${event}.wav`,
  );
  return existsSync(path) ? path : undefined;
}

function detached(command: string, args: string[]): void {
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.unref();
  } catch {}
}

export function persistentAlertArgs(title: string, message: string, sound?: string): string[] {
  const args = [
    "--title", title,
    "--message", message,
    "--close-label", "Dismiss",
    "--sender", "com.apple.Terminal",
  ];
  if (sound) args.push("--sound", sound);
  return args;
}

function alerterPath(): string | undefined {
  return ["/opt/homebrew/bin/alerter", "/usr/local/bin/alerter"].find(existsSync);
}

export function sendMacNotification(event: NotificationEvent, title: string, message: string): void {
  const sound = openCodeSound(event);
  const alertCommand = alerterPath();
  if ((event === "question" || event === "permission") && alertCommand) {
    detached(alertCommand, persistentAlertArgs(title, message, sound ? undefined : FALLBACK_SOUNDS[event]));
    if (sound) detached("/usr/bin/afplay", ["-v", "1", sound]);
    return;
  }
  const soundClause = sound ? "" : ` sound name "${FALLBACK_SOUNDS[event]}"`;
  const script = `display notification "${escapeAppleScript(message)}" with title "${escapeAppleScript(title)}"${soundClause}`;
  detached("/usr/bin/osascript", ["-e", script]);
  if (sound) detached("/usr/bin/afplay", ["-v", "1", sound]);
}

const defaultRuntime: NotificationRuntime = {
  isFocused: isTerminalFocused,
  send: sendMacNotification,
  managedByRex: () => Boolean(process.env.REX_BLOCK && !process.env.TMUX && !process.env.HERDR_ENV),
  testRex: () => {
    const title = Buffer.from("Pi notification test").toString("base64");
    process.stdout.write(`\x1b]7501;id=pi-notification-test:state=done:app=pi:title=${title}\x1b\\`);
  },
};

export function registerNotifications(pi: any, runtime: NotificationRuntime = defaultRuntime): void {
  let enabled = true;
  let agentRunning = false;
  let outcome: NotificationEvent | "aborted" = "complete";
  let planReady = false;
  let lastEvent = "";
  let lastEventAt = 0;

  function title(cwd: string): string {
    const project = basename(cwd);
    return project ? `Pi (${project})` : "Pi";
  }

  function emit(event: NotificationEvent, ctx: any, force = false, dedupKey: string = event): boolean {
    if (!enabled || ctx?.mode !== "tui") return false;
    // Pi reports OSC 7501 natively. Rex owns focus, sounds and clickable
    // notifications, just as it does for OpenCode; never send a second alert.
    if (runtime.managedByRex?.()) return false;
    const now = Date.now();
    if (!force && runtime.isFocused()) return false;
    if (!force && lastEvent === dedupKey && now - lastEventAt < 1000) return false;
    lastEvent = dedupKey;
    lastEventAt = now;
    runtime.send(event, title(ctx.cwd || process.cwd()), EVENT_MESSAGES[event]);
    return true;
  }

  pi.on("session_start", () => {
    agentRunning = false;
    outcome = "complete";
  });

  pi.on("before_agent_start", () => {
    agentRunning = true;
    outcome = "complete";
    planReady = false;
  });

  pi.on("agent_before_settle", (event: any) => {
    outcome = event?.outcome === "error" ? "error" : event?.outcome === "aborted" ? "aborted" : "complete";
  });

  pi.on("agent_settled", (_event: any, ctx: any) => {
    agentRunning = false;
    if (!planReady && outcome !== "aborted") emit(outcome, ctx);
  });

  pi.on("ui_prompt_start", (event: any, ctx: any) => {
    const title = String(event?.title || "Pi is waiting for input");
    const kind = String(event?.kind || "");
    pi.events?.emit?.("herdr:blocked", { active: true, label: title });
    if (!agentRunning && kind === "custom") return;
    const eventType = kind === "confirm" || /permission|approve|approval|allow|authorize|trust/i.test(title)
      ? "permission"
      : "question";
    emit(eventType, ctx, false, `${eventType}:${kind}:${title}`);
  });

  pi.on("ui_prompt_end", () => {
    pi.events?.emit?.("herdr:blocked", { active: false });
  });

  pi.events?.on?.(EVENTS.planReady, (data: any) => {
    planReady = true;
    emit("plan_exit", data?.ctx);
  });

  const notificationCommand = {
    description: "Pi desktop notifications: /notify [status|on|off|test]",
    handler: async (args: string, ctx: any) => {
      const action = args.trim().toLowerCase() || "status";
      if (runtime.managedByRex?.()) {
        if (action === "test") {
          runtime.testRex?.();
          ctx.ui.notify("Native Rex notification test sent; background Rex to test macOS delivery", "info");
        } else {
          ctx.ui.notify("Notifications are managed by Rex for both agents: Settings > Notifications > Program Activity", "info");
        }
        return;
      }
      if (action === "on") {
        enabled = true;
        ctx.ui.notify("Desktop notifications enabled", "info");
      } else if (action === "off") {
        enabled = false;
        ctx.ui.notify("Desktop notifications disabled", "info");
      } else if (action === "test") {
        const wasEnabled = enabled;
        enabled = true;
        emit("complete", ctx, true);
        enabled = wasEnabled;
        ctx.ui.notify("Test notification sent", "info");
      } else if (action === "status") {
        ctx.ui.notify(`Desktop notifications: ${enabled ? "on" : "off"}; focused terminal alerts are suppressed`, "info");
      } else {
        ctx.ui.notify("Usage: /notify [status|on|off|test]", "warning");
      }
    },
  };
  pi.registerCommand("notify", notificationCommand);
  pi.registerCommand("rex", {
    ...notificationCommand,
    description: "Shared Rex integration: /rex [status|test]",
  });
}

export default function notifications(pi: any): void {
  registerNotifications(pi);
}
