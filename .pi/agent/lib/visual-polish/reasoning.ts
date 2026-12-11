import { AssistantMessageComponent, InteractiveMode } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { ReasoningDisplayMode } from "../config/appearance.ts";
import { UI_COLORS } from "./colors.ts";
import { RoundedPanel } from "./panels.ts";

export const REASONING_ICON = "󰧑";
const PRESENTATION_PATCH = Symbol.for("rabeez.pi.reasoning-presentation");
const CONTROL_PATCH = Symbol.for("rabeez.pi.reasoning-controls");

/** Count provider content items, not streaming deltas/tokens/paragraphs. */
export function reasoningRunCounts(message: any): number[] {
  const content = Array.isArray(message?.content) ? message.content : [];
  const counts: number[] = [];
  for (let i = 0; i < content.length; i++) {
    if (content[i]?.type !== "thinking") continue;
    let count = 0;
    for (; i < content.length && content[i]?.type === "thinking"; i++) {
      if (typeof content[i].thinking === "string" && content[i].thinking.trim()) count++;
    }
    i--;
    if (count) counts.push(count);
  }
  return counts;
}

/** Deliberately no handleMouse/MouseRegion/child hit-testing: this is read-only. */
export class ReasoningBlock {
  private body: any;
  private count = 0;
  private padding = 1;
  private readonly getTheme: () => any;
  private readonly getMode: () => ReasoningDisplayMode;
  private panel?: RoundedPanel;

  constructor(body: any, count: number, getTheme: () => any, getMode: () => ReasoningDisplayMode, padding = 1) {
    this.body = body;
    this.count = count;
    this.getTheme = getTheme;
    this.getMode = getMode;
    this.padding = padding;
  }

  update(body: any, count: number, padding: number): void {
    this.body = body; this.count = count; this.padding = padding;
  }

  render(width: number): string[] {
    if (!this.count) return [];
    const theme = this.getTheme();
    const padding = Math.min(Math.max(0, this.padding), Math.max(0, width - 1));
    const available = Math.max(1, width - padding);
    const title = theme.fg(UI_COLORS.primary, `${REASONING_ICON} ${theme.bold("Reasoning")}`);
    let lines: string[];
    if (this.getMode() === "minimized") {
      lines = [title + theme.fg(UI_COLORS.muted, ` · ${this.count} item${this.count === 1 ? "" : "s"}`)];
    } else if (available >= 8) {
      // Native thinking Markdown already has outputPad; don't double its inset.
      this.panel ??= new RoundedPanel(this.body, theme, title, 0, "main");
      this.panel.update(this.body, theme, title, 0);
      lines = this.panel.render(available);
    } else {
      lines = [title, ...this.body.render(available)];
    }
    return lines.map((line) => " ".repeat(padding) + truncateToWidth(line, available, "…"));
  }

  invalidate(): void { this.panel = undefined; this.body.invalidate?.(); }
}

interface ReasoningPresentationOptions {
  getTheme: () => any;
  getMode: () => ReasoningDisplayMode;
  setMode?: (mode: ReasoningDisplayMode) => ReasoningDisplayMode;
  toggleMode?: () => ReasoningDisplayMode;
  onUnsupported?: () => void;
  assistantClass?: any;
  controlClass?: any;
}

/**
 * Reuse native text/thinking Markdown and streaming slots. Replace ONLY the
 * direct thinking MouseRegions after native layout; never rewrite messages,
 * signatures, model settings, tool components, or display-only transformers.
 */
export function installReasoningPresentation(options: ReasoningPresentationOptions): () => void {
  const prototype = (options.assistantClass ?? AssistantMessageComponent).prototype as any;
  prototype[PRESENTATION_PATCH]?.restore?.();
  const original = prototype.updateContent;
  if (typeof original !== "function") throw new Error("Pi reasoning renderer is unsupported");
  const blocks = new WeakMap<object, ReasoningBlock[]>();
  const owners = new Set<WeakRef<any>>();
  const tracked = new WeakSet<object>();
  let warned = false;
  function patched(this: any, message: any, ...args: any[]): void {
    const hidden = this.hideThinkingBlock;
    const overrides = this.thinkingVisibilityOverrides;
    this.hideThinkingBlock = false;
    overrides?.clear?.();
    try { original.call(this, message, ...args); }
    finally { this.hideThinkingBlock = hidden; }
    const counts = reasoningRunCounts(message);
    const children = this.contentContainer?.children;
    if (!Array.isArray(children)) return;
    // Shape detection avoids constructor-identity failures with bundled SDKs.
    const isThinkingRegion = (child: any) => typeof child?.onMouse === "function" && typeof child?.child?.render === "function";
    if (children.filter(isThinkingRegion).length !== counts.length) {
      if (!warned) { warned = true; options.onUnsupported?.(); }
      return;
    }
    const previous = blocks.get(this);
    if (counts.length && !tracked.has(this)) { owners.add(new WeakRef(this)); tracked.add(this); }
    const next: ReasoningBlock[] = [];
    let index = 0;
    this.contentContainer.children = children.map((child: any) => {
      if (!isThinkingRegion(child)) return child;
      const count = counts[index];
      const block = previous?.[index] ?? new ReasoningBlock(child.child, count, options.getTheme, options.getMode, this.outputPad ?? 1);
      block.update(child.child, count, this.outputPad ?? 1);
      next.push(block); index++;
      return block;
    });
    blocks.set(this, next);
  }
  prototype.updateContent = patched;
  const restoreControls = installReasoningControls(options);
  const state = {
    restore() {
      if (prototype.updateContent !== patched) return;
      prototype.updateContent = original;
      restoreControls();
      for (const owner of owners) {
        const component = owner.deref();
        if (component?.lastMessage) original.call(component, component.lastMessage, component.isStreaming);
      }
      owners.clear();
      if (prototype[PRESENTATION_PATCH] === state) delete prototype[PRESENTATION_PATCH];
    },
  };
  prototype[PRESENTATION_PATCH] = state;
  return state.restore;
}

/** Keep native Ctrl+T/settings as global display controls, never per-item folds. */
function installReasoningControls(options: ReasoningPresentationOptions): () => void {
  if (!options.toggleMode || options.controlClass === false) return () => {};
  const prototype = (options.controlClass ?? InteractiveMode).prototype as any;
  prototype[CONTROL_PATCH]?.restore?.();
  const saved = new Map<string, { original: any; patched: any }>();
  const wrap = (name: string, create: (original: any) => any) => {
    const original = prototype[name];
    if (typeof original !== "function") return;
    const patched = create(original);
    saved.set(name, { original, patched }); prototype[name] = patched;
  };
  wrap("toggleThinkingBlockVisibility", () => function(this: any) {
    const mode = options.toggleMode!();
    this.hideThinkingBlock = mode === "minimized";
    this.showStatus?.(`Reasoning display: ${mode}`);
    this.ui?.requestRender?.();
  });
  if (options.setMode) {
    wrap("updateThinkingBlockVisibility", (original) => function(this: any, ...args: any[]) {
      this.hideThinkingBlock = options.setMode!(this.hideThinkingBlock ? "minimized" : "full") === "minimized";
      return original.apply(this, args);
    });
    wrap("showSettingsSelector", (original) => function(this: any, ...args: any[]) {
      this.hideThinkingBlock = options.getMode() === "minimized";
      return original.apply(this, args);
    });
  }
  const state = {
    restore() {
      for (const [name, methods] of saved) if (prototype[name] === methods.patched) prototype[name] = methods.original;
      if (prototype[CONTROL_PATCH] === state) delete prototype[CONTROL_PATCH];
    },
  };
  prototype[CONTROL_PATCH] = state;
  return state.restore;
}
