import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

type BusyContext = Pick<ExtensionCommandContext, "isIdle" | "ui">;

export async function confirmIfBusy(ctx: BusyContext, title: string, warning: string): Promise<boolean> {
  if (ctx.isIdle?.() !== false) return true;
  return await ctx.ui.select(`${title}\n${warning}`, ["No, cancel", "Yes, proceed"]) === "Yes, proceed";
}

// Some native commands reject a busy session. Use the TUI's abort path so
// queued prompts go back to the editor, and let the current operation settle.
export async function confirmAndSettle(
  ctx: BusyContext & Pick<ExtensionCommandContext, "abort" | "waitForIdle">,
  title: string,
  warning: string,
  behavior: "stop" | "wait" = "stop",
): Promise<boolean> {
  if (ctx.isIdle?.() !== false) return true;
  if (!await confirmIfBusy(ctx, title, warning)) return false;
  if (ctx.isIdle() === false) {
    if (behavior === "stop") ctx.abort();
    await ctx.waitForIdle();
  }
  return true;
}
