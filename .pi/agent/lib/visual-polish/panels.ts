import { UI_COLORS, uiBg, type UIBackgroundRole } from "./colors.ts";
import { MouseRegion, truncateToWidth, visibleWidth, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";

/** A quiet, width-safe frame. The inner component retains its own interactions. */
export class RoundedPanel {
  inner: any;
  private theme: any;
  private title: string;
  private padding: number;
  private background: UIBackgroundRole;
  private bottomLabel?: string;
  private cache?: { width: number; inset: number; title: string; style: string; source: string[]; lines: string[] };

  constructor(inner: any, theme: any, title: string, padding = 1, background: UIBackgroundRole = "panel", bottomLabel?: string) {
    this.inner = inner;
    this.theme = theme;
    this.title = title;
    this.padding = padding;
    this.background = background;
    this.bottomLabel = bottomLabel;
  }

  update(inner: any, theme: any, title: string, padding = this.padding): void {
    this.inner = inner;
    this.theme = theme;
    this.title = title;
    this.padding = padding;
  }

  render(width: number): string[] {
    if (width < 6) return this.inner.render(Math.max(1, width));
    const inset = Math.min(this.padding, Math.max(0, Math.floor((width - 4) / 2)));
    const bodyWidth = width - 2 - inset * 2;
    const border = (text: string) => this.theme.fg(UI_COLORS.border, text);
    const title = truncateToWidth(` ${this.title} `, width - 2, "…");
    const source = this.inner.render(bodyWidth);
    const style = border("│") + uiBg(this.theme, this.background, " ");
    if (this.cache?.width === width && this.cache.inset === inset && this.cache.title === title && this.cache.style === style && this.cache.source === source) return this.cache.lines;
    const top = border("╭") + title + border("─".repeat(Math.max(0, width - 2 - visibleWidth(title))) + "╮");
    const body = source.map((line: string) => {
      const fitted = truncateToWidth(line, bodyWidth);
      const padded = " ".repeat(inset) + fitted + " ".repeat(Math.max(0, bodyWidth - visibleWidth(fitted)) + inset);
      return border("│") + uiBg(this.theme, this.background, padded) + border("│");
    });
    const label = this.bottomLabel ? ` ${width >= visibleWidth(this.bottomLabel) + 6 ? this.bottomLabel : "▴"} ` : "";
    const rule = width - 2 - visibleWidth(label);
    const bottom = border(`╰${"─".repeat(Math.max(0, rule - Number(Boolean(label))))}`)
      + (label ? this.theme.fg(UI_COLORS.muted, label) + border("─") : "") + border("╯");
    const lines = [top, ...body, bottom];
    this.cache = { width, inset, title, style, source, lines };
    return lines;
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    // MouseRegion forwards to the child with Pi's capture and focus semantics.
    const mouse = new MouseRegion(this.inner, () => undefined);
    if (event.width < 6) return mouse.handleMouse(event);
    const inset = Math.min(this.padding, Math.max(0, Math.floor((event.width - 4) / 2)));
    if (event.y <= 0 || event.y >= event.height - 1 || event.x <= inset || event.x >= event.width - 1 - inset) return undefined;
    return mouse.handleMouse({
      ...event, x: event.x - 1 - inset, y: event.y - 1,
      width: Math.max(1, event.width - 2 - inset * 2), height: Math.max(0, event.height - 2),
    });
  }

  handleInput(data: string): unknown { return this.inner?.handleInput?.(data); }
  invalidate(): void { this.cache = undefined; this.inner?.invalidate?.(); }
}
