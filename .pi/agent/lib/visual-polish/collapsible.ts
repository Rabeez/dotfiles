import { truncateToWidth, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import { RoundedPanel } from "./panels.ts";

/** Native Pi owns ordinary tool expansion; custom cards register their local toggle. */
export class CollapsibleToolResultComponent {
  inner: any;
  private theme: any;
  private summary: (expanded: boolean, width?: number) => string;
  private createDetails: () => any;
  private expanded = false;
  private padding = 1;
  private panel: RoundedPanel | undefined;
  private renderedWidth = 0;
  private renderedHeight = 0;
  private onToggle?: (expanded: boolean) => void;

  constructor(summary: (expanded: boolean, width?: number) => string, createDetails: () => any, theme: any) {
    this.summary = summary;
    this.createDetails = createDetails;
    this.theme = theme;
  }

  update(summary: (expanded: boolean, width?: number) => string, createDetails: () => any, theme: any, expanded: boolean, padding = 1): void {
    this.summary = summary;
    this.createDetails = createDetails;
    this.theme = theme;
    this.expanded = expanded;
    this.padding = Math.max(0, Math.floor(padding));
    // Lazy: never ask a downstream renderer to expand until the user does.
    this.inner = expanded ? createDetails() : this.inner;
    this.panel = undefined;
  }

  setToggleHandler(handler?: (expanded: boolean) => void): void { this.onToggle = handler; }

  render(width: number): string[] {
    this.renderedWidth = width;
    const padding = Math.min(this.padding, Math.max(0, width - 1));
    const available = Math.max(1, width - padding);
    const title = this.summary(this.expanded, this.expanded && available >= 6 ? Math.max(1, available - 4) : available);
    let lines: string[];
    if (this.expanded && available >= 6) {
      this.inner ??= this.createDetails();
      this.panel ??= new RoundedPanel(this.inner, this.theme, title, 1, "panel", "Collapse ▴");
      lines = this.panel.render(available);
    } else {
      lines = [truncateToWidth(title, available, "…")];
      // At very narrow widths keep details accessible without a broken frame.
      if (this.expanded) {
        this.inner ??= this.createDetails();
        for (const line of this.inner.render(available)) lines.push(line);
        lines.push(this.theme.fg("muted", "▴"));
      }
    }
    this.renderedHeight = lines.length;
    return lines.map((line) => " ".repeat(padding) + truncateToWidth(line, available, "…"));
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const click = event.type === "click" && event.button === "left";
    const disclosure = event.y === 0 || (this.expanded && event.y === this.renderedHeight - 1);
    if (click && disclosure) {
      if (event.shift || event.alt || event.ctrl) return { handled: true, render: false };
      // If there's no local toggle, let Pi's enclosing native tool region own it.
      if (!this.onToggle) return undefined;
      this.expanded = !this.expanded;
      if (this.expanded) this.inner = this.createDetails();
      this.panel = undefined;
      this.onToggle(this.expanded);
      return { handled: true, render: true };
    }
    if (!this.expanded) return undefined;
    const padding = Math.min(this.padding, Math.max(0, this.renderedWidth - 1));
    const result = this.panel?.handleMouse({
      ...event, x: event.x - padding, width: this.renderedWidth - padding, height: this.renderedHeight,
    });
    if (result) return result;
    // Keep selection, links and wheel scrolling native. Body clicks must not
    // bubble into Pi's tool toggle unless the nested component handles them.
    if (click) return { handled: true, render: false };
    return undefined;
  }

  handleInput(data: string): unknown { return this.inner?.handleInput?.(data); }
  invalidate(): void { this.panel = undefined; this.inner?.invalidate?.(); }
}
