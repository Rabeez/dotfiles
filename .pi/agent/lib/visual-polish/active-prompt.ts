import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease, matchesKey, replaceControlCharacters, stripTerminalSequences, truncateToWidth, visibleWidth,
  type Component, type TUI, type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { wrapFileLine } from "./code-rendering.ts";

const LABEL = "You asked";
type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;
type Prompt = { text: string; excerpt: string };

export function activePromptFromMessage(message: unknown): Prompt | undefined {
  if (!message || typeof message !== "object" || !("role" in message) || message.role !== "user" || !("content" in message)) return;
  const content = message.content;
  const original = typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => {
    if (block?.type === "text") return block.text;
    if (block?.type === "image") return "[Image attachment]";
    return "";
  }).filter(Boolean).join("\n\n") : "";
  // Preserve line breaks and indentation in the popup, but never interpret submitted terminal controls.
  const text = stripTerminalSequences(original).replace(/\r\n?/g, "\n").replaceAll("\t", "    ")
    .split("\n").map(replaceControlCharacters).join("\n");
  const excerpt = text.replace(/\s+/g, " ").trim();
  // The subagents extension can project notifications as user-role messages.
  if (!excerpt || /^<pi_subagents_notice\s[^>]*origin="automated message from the pi-subagents extension/.test(excerpt)) return;
  return { text, excerpt };
}

export function renderActivePrompt(excerpt: string, width: number, theme: Theme, level: ThinkingLevel): string[] {
  const accent = theme.getThinkingBorderColor(level);
  const label = truncateToWidth(LABEL, width, "…");
  const room = width - visibleWidth(label) - 2;
  const preview = room > 0 ? `  ${theme.fg("dim", truncateToWidth(excerpt, room, "…"))}` : "";
  return [accent(theme.bold(label)) + preview, `\x1b[2m${accent("─".repeat(width))}\x1b[22m`];
}

export class ActivePromptOverlay implements Component {
  private offset = 0;
  private page = 1;
  private end = 0;
  private width = 0;
  private reflow?: { width: number; lines: string[] };

  private readonly text: string;
  private readonly tui: Pick<TUI, "terminal" | "requestRender">;
  private readonly theme: () => Theme;
  private readonly level: () => ThinkingLevel;
  private readonly close: () => void;

  constructor(text: string, tui: Pick<TUI, "terminal" | "requestRender">, theme: () => Theme, level: () => ThinkingLevel, close: () => void) {
    this.text = text;
    this.tui = tui;
    this.theme = theme;
    this.level = level;
    this.close = close;
  }

  private scrollTo(offset: number): void {
    this.offset = Math.max(0, Math.min(this.end, offset));
  }

  handleInput(data: string): void {
    if (isKeyRelease(data)) return;
    if (matchesKey(data, "escape")) return this.close();
    if (matchesKey(data, "up")) this.scrollTo(this.offset - 1);
    else if (matchesKey(data, "down")) this.scrollTo(this.offset + 1);
    else if (matchesKey(data, "pageUp")) this.scrollTo(this.offset - this.page);
    else if (matchesKey(data, "pageDown")) this.scrollTo(this.offset + this.page);
    else if (matchesKey(data, "home")) this.scrollTo(0);
    else if (matchesKey(data, "end")) this.scrollTo(this.end);
    else return;
    this.tui.requestRender();
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type === "wheel" && event.wheelDelta) {
      this.scrollTo(this.offset + event.wheelDelta);
      return { handled: true, render: true };
    }
    if (event.type === "click" && event.button === "left" && event.y === 0 && event.x >= this.width - 4 && this.width >= 8) {
      this.close();
      return { handled: true };
    }
  }

  render(width: number): string[] {
    this.width = width;
    const height = Math.min(30, Math.max(1, this.tui.terminal.rows - 2));
    const theme = this.theme();
    const accent = theme.getThinkingBorderColor(this.level());
    if (width < 8 || height < 4) return [accent(truncateToWidth(LABEL, width, "…"))];
    const inner = width - 2;
    if (this.reflow?.width !== inner) {
      const lines = this.text.split("\n").flatMap((line) => wrapFileLine(line, inner));
      this.reflow = { width: inner, lines };
    }
    const { lines } = this.reflow;
    this.page = Math.min(lines.length, height - 3);
    this.end = Math.max(0, lines.length - this.page);
    this.scrollTo(this.offset);
    const border = (text: string) => theme.fg("borderMuted", text);
    const row = (text: string) => border("│") + truncateToWidth(text, inner, "…", true) + border("│");
    const title = truncateToWidth(` ${LABEL} `, inner - 3, "…");
    const status = this.end ? `  ${this.offset + 1}–${this.offset + this.page}/${lines.length} · ↑↓ / PgUp PgDn` : "";
    return [
      border("╭") + accent(theme.bold(title)) + border(`${"─".repeat(inner - 3 - visibleWidth(title))} × ╮`),
      ...lines.slice(this.offset, this.offset + this.page).map((line) => row(theme.fg("text", line))),
      row(theme.fg("dim", ` Esc close${status}`)),
      border(`╰${"─".repeat(inner)}╯`),
    ];
  }

  invalidate(): void { this.reflow = undefined; }
}

export class ActivePromptStrip implements Component {
  private prompt?: Prompt;
  private overlay?: AbortController;

  private readonly ui: ExtensionContext["ui"];
  private readonly level: () => ThinkingLevel;
  private readonly paint: () => void;

  constructor(ui: ExtensionContext["ui"], level: () => ThinkingLevel, paint: () => void) {
    this.ui = ui;
    this.level = level;
    this.paint = paint;
  }

  get visible(): boolean { return this.prompt !== undefined; }

  accept(message: unknown): void {
    const prompt = activePromptFromMessage(message);
    if (prompt) {
      this.prompt = prompt;
      this.paint();
    }
  }

  restore(branch: readonly { type: string; message?: unknown }[]): void {
    this.overlay?.abort();
    this.overlay = undefined;
    // The branch contains delivered messages, not prompts waiting in the editor queue.
    for (let i = branch.length - 1; i >= 0; i--) {
      const entry = branch[i];
      const prompt = entry.type === "message" ? activePromptFromMessage(entry.message) : undefined;
      if (!prompt) continue;
      this.prompt = prompt;
      this.paint();
      return;
    }
    if (!this.prompt) return;
    this.prompt = undefined;
    this.paint();
  }

  reset(): void {
    this.restore([]);
  }

  render(width: number): string[] {
    return this.prompt ? renderActivePrompt(this.prompt.excerpt, width, this.ui.theme, this.level()) : [];
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left" || event.y !== 0 || !this.prompt) return;
    if (!this.overlay) void this.open(this.prompt.text);
    return { handled: true };
  }

  private async open(text: string): Promise<void> {
    const request = this.overlay = new AbortController();
    let close: (() => void) | undefined;
    try {
      await this.ui.custom<void>((tui, _theme, _keys, done) => {
        close = () => done();
        request.signal.addEventListener("abort", close, { once: true });
        return new ActivePromptOverlay(text, tui, () => this.ui.theme, this.level, close);
      }, {
        overlay: true,
        overlayOptions: { anchor: "center", width: "90%", maxHeight: 30, margin: 1 },
      });
    } catch {
      if (!request.signal.aborted) this.ui.notify("Unable to open the active prompt", "error");
    } finally {
      if (close) request.signal.removeEventListener("abort", close);
      if (this.overlay === request) this.overlay = undefined;
    }
  }

  invalidate(): void {}
}
