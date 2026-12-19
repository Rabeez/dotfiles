import { setTimeout as delay } from "node:timers/promises";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  matchesKey, replaceControlCharacters, stripTerminalSequences, truncateToWidth, visibleWidth,
  type TUI, type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { formatFileDiff, loadFileDiff, SPLIT_DIFF_WIDTH } from "./file-diff.ts";
import type { ModifiedFile } from "./modified-files.ts";
import { wrapFileLine } from "../visual-polish/code-rendering.ts";

export class FileDiffOverlay {
  private readonly lifetime = new AbortController();
  private formatting?: AbortController;
  private source?: Awaited<ReturnType<typeof loadFileDiff>>;
  private message = "Reading Git diff…";
  private view?: { lines: string[]; mode: string; width: number };
  private width?: number;
  private offset = 0;
  private page = 1;
  private frameWidth = 0;
  private renderedLength = 0;
  private readonly file: ModifiedFile;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly close: () => void;

  constructor(cwd: string, file: ModifiedFile, tui: TUI, theme: Theme, close: () => void) {
    this.file = file;
    this.tui = tui;
    this.theme = theme;
    this.close = close;
    void loadFileDiff(cwd, file, this.lifetime.signal).then((source) => {
      if (this.lifetime.signal.aborted) return;
      this.source = source.patch ? source : undefined;
      this.message = source.patch ? "Formatting diff…" : "No changes remain for this file.";
      this.tui.requestRender();
    }, (error: NodeJS.ErrnoException) => {
      if (this.lifetime.signal.aborted) return;
      this.message = error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "This diff is too large to display." : "Unable to read this file’s Git diff.";
      this.tui.requestRender();
    });
  }

  private reflow(width: number) {
    if (!this.source || this.width === width) return;
    const resizing = this.width !== undefined;
    this.width = width;
    this.formatting?.abort();
    const request = this.formatting = new AbortController();
    const { root, patch } = this.source;
    const format = async () => {
      if (resizing) await delay(75, undefined, { signal: request.signal });
      let view;
      try {
        if (width < 20) throw new Error("Too narrow for Delta");
        let split = width >= SPLIT_DIFF_WIDTH;
        let output = await formatFileDiff(root, patch, width, request.signal, split);
        // Delta wraps split panes itself. If its column measurement disagrees
        // with the terminal, use unified output rather than clipping a pane.
        if (split && output.some((line) => visibleWidth(line) > width)) {
          split = false;
          output = await formatFileDiff(root, patch, width, request.signal, split);
        }
        const lines = split ? output : output.flatMap((line) => wrapFileLine(line, width));
        view = { lines, mode: split ? "Side by side" : "Unified", width };
      } catch {
        if (request.signal.aborted) return;
        const lines = patch.replace(/\n$/, "").split("\n").flatMap((line) => {
          const role = line.startsWith("+") ? "toolDiffAdded" : line.startsWith("-") ? "toolDiffRemoved" : "toolOutput";
          return wrapFileLine(this.theme.fg(role, line), width);
        });
        view = { lines, mode: "Unified · Git fallback", width };
      }
      if (request.signal.aborted) return;
      if (this.view) this.offset = Math.round(this.offset * view.lines.length / Math.max(1, this.view.lines.length));
      this.view = view;
      this.tui.requestRender();
    };
    void format().catch(() => {}); // A newer width or dismissal can cancel the debounce.
  }

  private move(offset: number, renderedLength = this.renderedLength) {
    this.renderedLength = renderedLength;
    const end = Math.max(0, renderedLength - this.page);
    this.offset = Math.max(0, Math.min(end, offset));
  }

  handleInput(data: string): void {
    if (matchesKey(data, "escape") || matchesKey(data, "q")) return this.close();
    if (matchesKey(data, "up") || matchesKey(data, "k")) this.move(this.offset - 1);
    else if (matchesKey(data, "down") || matchesKey(data, "j")) this.move(this.offset + 1);
    else if (matchesKey(data, "pageUp")) this.move(this.offset - this.page);
    else if (matchesKey(data, "pageDown")) this.move(this.offset + this.page);
    else if (matchesKey(data, "home")) this.move(0);
    else if (matchesKey(data, "end")) this.move(Infinity);
    else return;
    this.tui.requestRender();
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type === "wheel" && event.wheelDelta) {
      this.move(this.offset + event.wheelDelta);
      return { handled: true, render: true };
    }
    if (event.type === "click" && event.button === "left") {
      if (event.y === 0 && event.x >= this.frameWidth - 4) this.close();
      return { handled: true };
    }
  }

  render(width: number) {
    this.frameWidth = width;
    const height = Math.max(1, this.tui.terminal.rows - 2);
    const path = replaceControlCharacters(stripTerminalSequences(this.file.path));
    const title = ` Diff · ${path} `;
    if (width < 6 || height < 4) return [truncateToWidth(title, width)];
    const inner = width - 2;
    this.reflow(inner);
    const inlinePath = visibleWidth(title) <= inner - 3;
    const titleRows = inlinePath ? [] : wrapFileLine(path, inner - 2).map((line) => this.theme.fg("accent", ` ${line}`));
    // Keep ordinary paths in view during scrolling. Exceptional paths go into
    // the scrollable document so their header can't crowd out the diff body.
    const pinned = titleRows.length <= Math.floor((height - 4) / 2) ? titleRows : [];
    const scrollable = pinned.length ? [] : titleRows;
    this.page = height - 3 - pinned.length;
    const view = this.view?.width === inner ? this.view : undefined;
    const content = view?.lines ?? wrapFileLine(this.theme.fg("muted", this.message), inner);
    const lines = scrollable.length ? [...scrollable, ...content] : content;
    this.move(this.offset, lines.length);
    const border = (text: string) => this.theme.fg("borderAccent", text);
    const row = (text: string) => `${border("│")}${truncateToWidth(text, inner, "…", true)}\x1b[0m${border("│")}`;
    const caption = view
      ? `${view.mode} · ${this.offset + 1}–${Math.min(lines.length, this.offset + this.page)}/${lines.length}  |  ` : "";
    return [
      border("╭") + this.theme.fg("accent", truncateToWidth(inlinePath ? title : " Diff ", inner - 3, "", true)) + border(" × ╮"),
      ...pinned.map(row),
      ...Array.from({ length: this.page }, (_, i) => row(lines[this.offset + i] ?? "")),
      row(this.theme.fg("muted", ` ${caption}↑↓ / PgUp PgDn scroll · Esc close`)),
      border(`╰${"─".repeat(inner)}╯`),
    ];
  }

  invalidate(): void {}
  dispose(): void {
    this.lifetime.abort();
    this.formatting?.abort();
  }
}

export async function showFileDiff(ui: ExtensionContext["ui"], cwd: string, file: ModifiedFile, signal: AbortSignal) {
  let close: (() => void) | undefined;
  try {
    await ui.custom<void>((tui, theme, _keys, done) => {
      close = () => done();
      signal.addEventListener("abort", close, { once: true });
      return new FileDiffOverlay(cwd, file, tui, theme, close);
    }, {
      overlay: true,
      overlayOptions: { anchor: "center", width: "96%", margin: 1 },
    });
  } finally {
    if (close) signal.removeEventListener("abort", close);
  }
}
