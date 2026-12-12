import { InteractiveMode, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface ReloadHost {
  session: { isIdle: boolean; waitForIdle(): Promise<void> };
  isShuttingDown?: boolean;
  shutdownRequested?: boolean;
  showStatus(text: string): void;
  handleReloadCommand(): Promise<void>;
}

// The TUI consumes the built-in /reload before extension commands and input
// hooks. Wrap its handler so the deferred call won't submit text or clear drafts.
export function installQueuedReload(
  prototype = InteractiveMode.prototype as unknown as ReloadHost,
): () => void {
  const original = prototype.handleReloadCommand;
  if (typeof original !== "function") return () => {};

  const pending = new WeakSet<ReloadHost>();
  let active = true;
  async function reload(this: ReloadHost): Promise<void> {
    const session = this.session;
    if (typeof session.waitForIdle !== "function") return original.call(this);
    if (pending.has(this)) return;
    pending.add(this);
    try {
      if (!session.isIdle) {
        this.showStatus("Reload queued. Pi will reload when it’s idle.");
        do {
          await session.waitForIdle();
          if (!active || this.isShuttingDown || this.shutdownRequested || this.session !== session) return;
        } while (!session.isIdle);
      }
      await original.call(this);
    } finally {
      pending.delete(this);
    }
  }

  prototype.handleReloadCommand = reload;
  return () => {
    active = false;
    if (prototype.handleReloadCommand === reload) prototype.handleReloadCommand = original;
  };
}

export default function (pi: ExtensionAPI): void {
  let restore: (() => void) | undefined;
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    restore?.();
    restore = installQueuedReload();
  });
  pi.on("session_shutdown", () => {
    restore?.();
    restore = undefined;
  });
}
