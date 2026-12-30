import { copyToClipboard, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease, matchesKey, replaceControlCharacters, stripTerminalSequences, truncateToWidth, visibleWidth,
  type Component, type TUI, type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { wrapFileLine } from "./code-rendering.ts";

const LABEL = "You asked";
const PREVIEW_ROWS = 2;
export const ACTIVE_PROMPT_HEIGHT = PREVIEW_ROWS + 1; // Includes the divider.
const graphemes = new Intl.Segmenter();
const words = new Intl.Segmenter(undefined, { granularity: "word" });
type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;
type Prompt = { text: string; excerpt: string };
type PromptRow = { text: string; start: number };
type TextRange = { start: number; end: number };
type SelectionActions = {
  copy: (text: string) => void;
  autoCopy: () => boolean;
  matchesCopy: (data: string) => boolean;
};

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
  const label = accent(theme.bold(truncateToWidth(LABEL, width, "…")));
  const preview = theme.fg("dim", truncateToWidth(excerpt, width * 3, "…"));
  const rows = width > visibleWidth(LABEL) + 2
    ? wrapFileLine(`${label}  ${preview}`, width)
    : [label, truncateToWidth(preview, width, "…")];
  return [
    rows[0] ?? "",
    rows.length > PREVIEW_ROWS ? truncateToWidth(`${rows[1]}…`, width, "…") : (rows[1] ?? ""),
    `\x1b[2m${accent("─".repeat(width))}\x1b[22m`,
  ];
}

export class ActivePromptOverlay implements Component {
  private offset = 0;
  private page = 1;
  private end = 0;
  private width = 0;
  private reflow?: { width: number; rows: PromptRow[] };
  private drag?: { x: number; y: number; anchor: TextRange };
  private selection?: TextRange;

  private readonly text: string;
  private readonly tui: Pick<TUI, "terminal" | "requestRender">;
  private readonly theme: () => Theme;
  private readonly level: () => ThinkingLevel;
  private readonly close: () => void;
  private readonly selectionActions?: SelectionActions;

  constructor(
    text: string, tui: Pick<TUI, "terminal" | "requestRender">, theme: () => Theme, level: () => ThinkingLevel,
    close: () => void, selectionActions?: SelectionActions,
  ) {
    this.text = text;
    this.tui = tui;
    this.theme = theme;
    this.level = level;
    this.close = close;
    this.selectionActions = selectionActions;
  }

  private scrollTo(offset: number): void {
    this.offset = Math.max(0, Math.min(this.end, offset));
  }

  handleInput(data: string): void {
    if (isKeyRelease(data)) return;
    if (matchesKey(data, "escape")) return this.close();
    if (this.selectionActions?.matchesCopy(data)) return this.copySelection();
    if (matchesKey(data, "up")) this.scrollTo(this.offset - 1);
    else if (matchesKey(data, "down")) this.scrollTo(this.offset + 1);
    else if (matchesKey(data, "pageUp")) this.scrollTo(this.offset - this.page);
    else if (matchesKey(data, "pageDown")) this.scrollTo(this.offset + this.page);
    else if (matchesKey(data, "home")) this.scrollTo(0);
    else if (matchesKey(data, "end")) this.scrollTo(this.end);
    else return;
    this.tui.requestRender();
  }

  private hit(x: number, y: number) {
    const row = this.reflow?.rows[this.offset + Math.max(0, Math.min(this.page - 1, y - 1))];
    if (!this.page || !row) return;
    const column = Math.max(0, Math.min(this.width - 2, x - 1));
    let left = 0;
    for (const { index, segment } of graphemes.segment(row.text)) {
      left += visibleWidth(segment);
      if (left > column) return { row, start: row.start + index, end: row.start + index + segment.length };
    }
    const end = row.start + row.text.length;
    return { row, start: end, end };
  }

  private copySelection(): void {
    if (!this.selection || this.selection.start === this.selection.end) return;
    this.selectionActions?.copy(this.text.slice(this.selection.start, this.selection.end));
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type === "wheel" && event.wheelDelta) {
      this.scrollTo(this.offset + event.wheelDelta);
      return { handled: true, render: true };
    }
    const { type, x, y } = event;
    if (type === "release" && this.drag) {
      this.updateDrag(x, y);
      this.drag = undefined;
      if (this.selectionActions?.autoCopy()) this.copySelection();
      return { handled: true, render: true };
    }
    if (event.button !== "left") return;
    if (type === "press") {
      this.selection = undefined;
      const anchor = y >= 1 && y <= this.page ? this.hit(x, y) : undefined;
      this.drag = anchor ? { x, y, anchor } : undefined;
      // Without capture, Pi's default selection uses whole terminal rows under overlays.
      return { capture: true };
    }
    if (type === "drag" && this.drag) {
      this.updateDrag(x, y);
      return { handled: true, render: true };
    }
    if (type !== "click") return;
    if (this.page && y === 0 && x >= this.width - 4) {
      this.close();
      return { handled: true };
    }
    const hit = y >= 1 && y <= this.page && x > 0 && x < this.width - 1 ? this.hit(x, y) : undefined;
    if (hit && event.clickCount === 2) {
      const word = words.segment(hit.row.text).containing(hit.start - hit.row.start);
      if (word) this.selection = { start: hit.row.start + word.index, end: hit.row.start + word.index + word.segment.length };
    } else if (hit && event.clickCount === 3) {
      this.selection = { start: hit.row.start, end: hit.row.start + hit.row.text.length };
    }
    if (this.selectionActions?.autoCopy()) this.copySelection();
    return { handled: true, render: true };
  }

  private updateDrag(x: number, y: number): void {
    if (!this.drag) return;
    const focus = this.hit(x, y);
    const { anchor } = this.drag;
    this.selection = focus && (x !== this.drag.x || y !== this.drag.y)
      ? { start: Math.min(anchor.start, focus.start), end: Math.max(anchor.end, focus.end) }
      : undefined;
  }

  private styleRow({ text, start }: PromptRow, theme: Theme): string {
    if (!this.selection || this.selection.end <= start || this.selection.start >= start + text.length) return theme.fg("text", text);
    const from = Math.max(0, this.selection.start - start);
    const to = this.selection.end - start;
    return theme.fg("text", text.slice(0, from) + theme.bg("selectedBg", text.slice(from, to)) + text.slice(to));
  }

  render(width: number): string[] {
    this.width = width;
    const height = Math.min(30, Math.max(1, this.tui.terminal.rows - 2));
    const theme = this.theme();
    const accent = theme.getThinkingBorderColor(this.level());
    if (width < 8 || height < 4) {
      this.page = 0;
      return [accent(truncateToWidth(LABEL, width, "…"))];
    }
    const inner = width - 2;
    if (this.reflow?.width !== inner) {
      let start = 0;
      const rows = this.text.split("\n").flatMap((line) => {
        let cursor = 0;
        const wrapped = wrapFileLine(line, inner).map((text) => {
          // Wrapping can skip spaces. Keep source offsets so copy preserves spaces and hard newlines.
          const index = line.indexOf(text, cursor);
          cursor = index + text.length;
          return { text, start: start + index };
        });
        start += line.length + 1;
        return wrapped;
      });
      this.reflow = { width: inner, rows };
    }
    const { rows } = this.reflow;
    this.page = Math.min(rows.length, height - 3);
    this.end = Math.max(0, rows.length - this.page);
    this.scrollTo(this.offset);
    const border = (text: string) => theme.fg("borderMuted", text);
    const row = (text: string) => border("│") + truncateToWidth(text, inner, "…", true) + border("│");
    const title = truncateToWidth(` ${LABEL} `, inner - 3, "…");
    const status = this.end ? `  ${this.offset + 1}–${this.offset + this.page}/${rows.length} · ↑↓ / PgUp PgDn` : "";
    return [
      border("╭") + accent(theme.bold(title)) + border(`${"─".repeat(inner - 3 - visibleWidth(title))} × ╮`),
      ...rows.slice(this.offset, this.offset + this.page).map((line) => row(this.styleRow(line, theme))),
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
    if (event.type !== "click" || event.button !== "left" || event.y >= PREVIEW_ROWS || !this.prompt) return;
    if (!this.overlay) void this.open(this.prompt.text);
    return { handled: true };
  }

  private async open(text: string): Promise<void> {
    const request = this.overlay = new AbortController();
    let close: (() => void) | undefined;
    try {
      await this.ui.custom<void>((tui, _theme, keys, done) => {
        close = () => done();
        request.signal.addEventListener("abort", close, { once: true });
        return new ActivePromptOverlay(text, tui, () => this.ui.theme, this.level, close, {
          autoCopy: () => "getCopyOnSelect" in tui && typeof tui.getCopyOnSelect === "function" ? tui.getCopyOnSelect() : true,
          matchesCopy: (data) => keys.matches(data, "app.message.copy"),
          copy: (selection) => void copyToClipboard(selection).catch(() => this.ui.notify("Unable to copy the selected prompt text", "error")),
        });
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
