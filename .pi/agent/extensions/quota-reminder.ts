import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CODEX_PROVIDER, codexQuotaFailure, codexQuotaReader } from "../lib/quota-reminder/codex.ts";
import { QuotaReminder, terminalNotification, type QuotaRead } from "../lib/quota-reminder/timer.ts";

interface Runtime {
  inRex(): boolean;
  send(title: string, body: string): void;
  read(ctx: ExtensionContext): QuotaRead;
  test(callback: () => void): () => void;
}

const runtime: Runtime = {
  inRex: () => Boolean(process.env.REX_BLOCK && process.stdout.isTTY && !process.env.TMUX),
  send: (title, body) => { process.stdout.write(terminalNotification(title, body)); },
  read: (ctx) => codexQuotaReader(() => ctx.modelRegistry.getApiKeyForProvider(CODEX_PROVIDER)),
  test: (callback) => {
    const timer = setTimeout(callback, 5_000);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

export function registerQuotaReminder(pi: ExtensionAPI, io: Runtime = runtime, reminder = new QuotaReminder()): void {
  let failure: ReturnType<typeof codexQuotaFailure>;
  let failed = false;
  let cancelTest: (() => void) | undefined;
  const active = (ctx: ExtensionContext) => ctx.mode === "tui" && io.inRex();
  const resetAttempt = () => { failure = undefined; failed = false; };
  const clear = () => {
    resetAttempt();
    reminder.cancel();
    cancelTest?.();
    cancelTest = undefined;
  };

  pi.on("session_start", clear);
  pi.on("session_shutdown", clear);
  pi.on("session_tree", clear);
  pi.on("agent_start", resetAttempt);
  pi.on("turn_end", ({ message }, ctx) => {
    if (!active(ctx) || message.role !== "assistant") return;
    failure = undefined;
    if (message.stopReason !== "error" && message.stopReason !== "aborted") {
      reminder.cancel(); // The conversation already made progress, possibly with another provider.
    } else if (message.stopReason === "error" && message.provider === CODEX_PROVIDER && message.errorMessage) {
      failure = codexQuotaFailure(message.errorMessage);
    }
  });
  pi.on("agent_before_settle", ({ outcome }) => { failed = outcome === "error"; });
  pi.on("agent_settled", ({ aborted }, ctx) => {
    const stopped = !aborted && failed ? failure : undefined;
    resetAttempt();
    if (!stopped || !active(ctx)) return;
    const label = pi.getSessionName() || basename(ctx.cwd) || "Pi";
    reminder.start({
      estimate: stopped.estimate,
      read: io.read(ctx),
      idle: () => ctx.isIdle(),
      notify: (verified) => {
        if (!active(ctx)) return;
        io.send(verified ? "Codex quota is back" : "Codex reset is due", `Pi · ${label} — return to the conversation to continue.`);
      },
    });
  });

  pi.registerCommand("quota-reminder", {
    description: "Rex Codex quota reminders: /quota-reminder [status|cancel|test]",
    handler: async (args, ctx) => {
      const action = args.trim() || "status";
      if (!active(ctx)) {
        ctx.ui.notify("Quota reminders are available in a Pi terminal pane in Rex.", "info");
      } else if (action === "test") {
        cancelTest?.();
        cancelTest = io.test(() => {
          cancelTest = undefined;
          if (active(ctx)) io.send("Rex quota reminder test", "Click to return to this Pi pane. No message will be sent.");
        });
        ctx.ui.notify("Test in 5s. Switch to another split or app. Rex › Settings › Notifications › System Notifications › Terminal notifications must be on.", "info");
      } else if (action === "cancel") {
        clear();
        ctx.ui.notify("Quota reminder canceled.", "info");
      } else if (action === "status") {
        const state = reminder.status();
        ctx.ui.notify(!state ? "No Codex quota reminder armed."
          : state.due ? `Next Codex quota check: ${new Date(state.due).toLocaleString()}.`
            : "Checking the Codex reset time…", "info");
      } else {
        ctx.ui.notify("Usage: /quota-reminder [status|cancel|test]", "warning");
      }
    },
  });
}

export default function (pi: ExtensionAPI): void {
  registerQuotaReminder(pi);
}
