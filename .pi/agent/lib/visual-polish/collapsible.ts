import { dispatchMouseEvent } from "@earendil-works/pi-tui/dist/tui.js";

export class CollapsibleToolResultComponent {
  inner: any;
  private theme: any;
  private expanded = false;
  private collapsible = false;
  private maxLines: number;
  private selfManaged: boolean;

  constructor(inner: any, theme: any, maxLines: number, selfManaged = false) {
    this.inner = inner;
    this.theme = theme;
    this.maxLines = maxLines;
    this.selfManaged = selfManaged;
  }

  update(inner: any, theme: any, expanded: boolean, maxLines: number, selfManaged = this.selfManaged): void {
    this.inner = inner;
    this.theme = theme;
    this.maxLines = maxLines;
    this.selfManaged = selfManaged;
    if (!selfManaged) this.expanded = expanded;
  }

  render(width: number): string[] {
    const lines = this.inner?.render?.(width) ?? [];
    this.collapsible = lines.length > this.maxLines;
    if (!this.collapsible) return lines;
    if (this.expanded) return [...lines, this.theme.fg("accent", "Click to collapse")];
    const headCount = Math.ceil(this.maxLines / 2);
    const tailCount = Math.floor(this.maxLines / 2);
    return [
      ...lines.slice(0, headCount),
      this.theme.fg("accent", `… ${lines.length - headCount - tailCount} lines hidden · Click to expand`),
      ...lines.slice(-tailCount),
    ];
  }

  handleInput(data: string): unknown { return this.inner?.handleInput?.(data); }
  handleMouse(event: any): unknown {
    const childResult = this.inner ? dispatchMouseEvent(this.inner, event) : undefined;
    if (childResult?.handled) return childResult;
    if (this.selfManaged && this.collapsible && event?.type === "click" && event?.button === "left") {
      this.expanded = !this.expanded;
      return { handled: true, render: true };
    }
    if (!this.collapsible && event?.type === "click" && event?.button === "left") return { handled: true, render: false };
    return childResult;
  }
  invalidate(): void { this.inner?.invalidate?.(); }
}
