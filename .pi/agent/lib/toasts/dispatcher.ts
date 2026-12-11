import { stripTerminalSequences } from "@earendil-works/pi-tui";

export type ToastVariant = "info" | "success" | "warning" | "error";
export interface Toast {
  key: string;
  message: string;
  variant: ToastVariant;
}
export type ShowToast = (ctx: any, options: any) => Promise<void>;
export const TOAST_ICONS = {
  lsp: " ",
  mcp: "󰅩 ",
  context: "󰧑 ",
  quota: "󰆼 ",
  sync: "󰓦 ",
} as const;
export function toastText(text: string): string {
  return stripTerminalSequences(text)
    .replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A bounded/coalescing queue around pi-toast's renderer, never a modal prompt. */
export class ToastDispatcher {
  private queue: Toast[] = [];
  private ctx: any;
  private tui: any;
  private running = false;
  private generation = 0;
  private warned = false;
  private close?: () => void;
  private readonly load: () => Promise<ShowToast>;
  constructor(load: () => Promise<ShowToast>) {
    this.load = load;
  }

  bind(ctx: any, tui: any): void {
    this.ctx = ctx;
    this.tui = tui;
  }
  push(toast: Toast): void {
    if (this.ctx?.mode !== "tui" || !this.tui) return;
    const next = {
      ...toast,
      message: [...toastText(toast.message)].slice(0, 400).join(""),
    };
    if (!next.message) return;
    const index = this.queue.findIndex((item) => item.key === next.key);
    if (index >= 0) this.queue[index] = next;
    else {
      if (this.queue.length >= 8) {
        const expendable = this.queue.findIndex(
          (item) => item.variant !== "error",
        );
        this.queue.splice(expendable >= 0 ? expendable : 0, 1);
      }
      if (next.variant === "error") this.queue.unshift(next);
      else this.queue.push(next);
    }
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const generation = this.generation;
    try {
      const show = await this.load();
      while (generation === this.generation && this.queue.length) {
        const item = this.queue.shift()!;
        await show(this.context(generation), {
          message: item.message,
          variant: item.variant,
          width: 64,
          position: "top-right",
          durationMs: item.variant === "error" ? 4000 : 2500,
        });
      }
    } catch (error) {
      if (generation === this.generation) {
        this.queue = [];
        if (!this.warned) {
          this.warned = true;
          try {
            this.ctx?.ui?.notify?.(
              `Toast unavailable: ${error instanceof Error ? error.message : String(error)}`,
              "warning",
            );
          } catch {}
        }
      }
    } finally {
      this.running = false;
      if (this.ctx?.mode === "tui" && this.queue.length) void this.drain();
    }
  }

  private context(generation: number): any {
    const ctx = this.ctx;
    const tui = this.tui;
    // Upstream uses custom() for its animation. Supply a *local* implementation
    // using raw TUI overlays: no ui_prompt lifecycle, keyboard capture, or modal
    // completion side effects. The public package still owns rendering/animation.
    const custom = async (factory: any, options: any) =>
      new Promise<void>((resolve) => {
        let closed = false;
        let handle: any;
        const done = () => {
          if (closed) return;
          closed = true;
          if (this.close === done) this.close = undefined;
          handle?.hide?.();
          resolve();
        };
        this.close = done;
        const guardedTui = new Proxy(tui, {
          get(target, property) {
            if (property === "requestRender")
              return () => {
                if (!closed) target.requestRender();
              };
            const value = target[property];
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
        const liveTheme = new Proxy(
          {},
          {
            get(_target, property) {
              const theme = ctx.ui.theme;
              // Category Nerd Font icon replaces upstream severity's Unicode icon.
              if (property === "fg")
                return (role: string, text: string) =>
                  ["ℹ", "✓", "⚠", "✕"].includes(text)
                    ? ""
                    : theme.fg(role, text);
              const value = theme[property];
              return typeof value === "function" ? value.bind(theme) : value;
            },
          },
        );
        try {
          const component = factory(guardedTui, liveTheme, {}, done);
          const wrapped = {
            render: (width: number) => (closed ? [] : component.render(width)),
            invalidate: () => component.invalidate?.(),
            dispose: done,
          };
          if (generation !== this.generation) {
            done();
            return;
          }
          const overlay =
            typeof options.overlayOptions === "function"
              ? options.overlayOptions()
              : options.overlayOptions;
          handle = tui.showOverlay(wrapped, { ...overlay, nonCapturing: true });
          tui.requestRender();
        } catch {
          done();
        }
      });
    return { ...ctx, ui: { ...ctx.ui, custom } };
  }

  dispose(): void {
    this.generation++;
    this.queue = [];
    this.close?.();
    this.ctx = null;
    this.tui = null;
  }
}
