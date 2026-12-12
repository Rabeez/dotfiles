import { AssistantMessageComponent } from "@earendil-works/pi-coding-agent";
import { Container, Markdown, MouseRegion, truncateToWidth, type MarkdownTheme } from "@earendil-works/pi-tui";
import { UI_COLORS } from "./colors.ts";
import { disclosure } from "./disclosure.ts";

const PATCH = Symbol.for("rabeez.pi.workflow-source");
const TAGGED_FENCE = /^```(?:js|javascript) workflow[ \t]*$/;
const HAS_TAG = /^```(?:js|javascript) workflow[ \t]*\r?$/m;

type Part = { markdown: string } | { source: string; closed: boolean };

/** Match the explicit reply-workflow tag, never plain JS or examples inside other fences. */
function workflowParts(markdown: string, streaming: boolean): Part[] {
  const lines = markdown.split("\n");
  const parts: Part[] = [];
  let proseStart = 0;
  let fence: { marker: string; tagged: boolean; start: number } | undefined;
  let comment = false;
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      const close = (fence.tagged ? /^(`{3,})[ \t]*$/ : /^ {0,3}(`{3,}|~{3,})[ \t]*$/).exec(line)?.[1];
      if (!close || close[0] !== fence.marker[0] || close.length < fence.marker.length) continue;
      if (fence.tagged) {
        // A closing line ending at the live cursor can still acquire more text.
        if (streaming && index === lines.length - 1) break;
        parts.push({ source: lines.slice(fence.start + 1, index).join("\n"), closed: true });
        proseStart = index + 1;
      }
      fence = undefined;
    } else if (comment || /^ {0,3}<!--/.test(line)) {
      comment = !line.includes("-->");
    } else {
      const open = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(line);
      if (!open) continue;
      const marker = (open[1] ?? open[2])!;
      const tagged = TAGGED_FENCE.test(line);
      fence = { marker, tagged, start: index };
      if (tagged) parts.push({ markdown: lines.slice(proseStart, index).join("\n") });
    }
  }
  if (fence?.tagged) parts.push({ source: lines.slice(fence.start + 1).join("\n"), closed: false });
  else parts.push({ markdown: lines.slice(proseStart).join("\n") });
  return parts;
}

class WorkflowSource extends Container {
  constructor(source: string, closed: boolean, streaming: boolean, markdownTheme: MarkdownTheme,
    getTheme: () => any, padding: number, expanded: boolean, onToggle: (value: boolean) => void) {
    super();
    const pending = streaming && !closed;
    const heading = {
      render(width: number) {
        const theme = getTheme();
        const label = pending ? theme.fg(UI_COLORS.muted, " Preparing workflow…")
          : theme.fg(UI_COLORS.secondary, `${disclosure(expanded)} Workflow source${closed ? "" : " (incomplete)"}`);
        const indent = Math.min(padding, Math.max(0, width - 1));
        return [" ".repeat(indent) + truncateToWidth(label, width - indent, "…")];
      },
      invalidate() {},
    };
    const body = () => {
      // A longer fence keeps arbitrary source visible as literal JavaScript.
      let longest = 2;
      for (const match of source.matchAll(/`{3,}/g)) longest = Math.max(longest, match[0].length);
      const fence = "`".repeat(longest + 1);
      return new Markdown(`${fence}js\n${source}\n${fence}`, padding, 0, markdownTheme);
    };
    const header = pending ? heading : new MouseRegion(heading, (event) => {
      if (event.type !== "click" || event.button !== "left") return undefined;
      expanded = !expanded;
      onToggle(expanded);
      refresh();
      return { handled: true, render: true };
    });
    const refresh = () => {
      this.clear();
      this.addChild(header);
      if (!pending && expanded) this.addChild(body());
    };
    refresh();
  }
}

interface NativeMarkdown {
  text: string;
  paddingX: number;
  theme: MarkdownTheme;
  options?: { transform?: (text: string, width: number) => string };
  render(width: number): string[];
}

/** Keep Pi's transform pipeline on the full assistant text before laying out the source disclosure. */
class WorkflowMarkdown extends Container {
  private snapshot?: { text: string; width: number; streaming: boolean; native: NativeMarkdown; hasWorkflow: boolean };
  private expanded = new Set<number>();
  private native!: NativeMarkdown;
  private streaming = false;

  private readonly getTheme: () => any;

  constructor(getTheme: () => any) { super(); this.getTheme = getTheme; }

  update(native: NativeMarkdown, streaming: boolean): void {
    this.native = native;
    this.streaming = streaming;
  }

  setExpanded(expanded: boolean): void {
    this.expanded.clear();
    if (expanded) {
      workflowParts(this.native.text, this.streaming).filter((part) => "source" in part)
        .forEach((_part, index) => this.expanded.add(index));
    }
    this.snapshot = undefined;
  }

  override invalidate(): void {
    this.snapshot = undefined;
    super.invalidate();
  }

  override render(width: number): readonly string[] {
    const { native, streaming, snapshot } = this;
    const text = native.text;
    if (!snapshot || snapshot.text !== text || snapshot.width !== width || snapshot.streaming !== streaming || snapshot.native !== native) {
      const display = native.options?.transform?.(text, Math.max(1, width - native.paddingX * 2)) ?? text;
      const padding = Math.min(native.paddingX, Math.max(0, Math.floor((width - 1) / 2)));
      this.clear();
      let workflow = 0;
      const parts = workflowParts(display, streaming);
      const hasWorkflow = parts.some((part) => "source" in part);
      this.snapshot = { text, width, streaming, native, hasWorkflow };
      if (!hasWorkflow) return native.render(width);
      for (const part of parts) {
        if ("markdown" in part) {
          if (part.markdown.trim()) this.addChild(new Markdown(part.markdown, padding, 0, native.theme));
        } else {
          const index = workflow++;
          this.addChild(new WorkflowSource(part.source, part.closed, streaming, native.theme, this.getTheme,
            padding, this.expanded.has(index), (expanded) => expanded ? this.expanded.add(index) : this.expanded.delete(index)));
        }
      }
    }
    return this.snapshot?.hasWorkflow ? super.render(width) : native.render(width);
  }
}

/** Replace only tagged assistant text slots after native layout. Keep lastMessage and the source Markdown intact. */
export function installWorkflowSourcePresentation(getTheme: () => any): () => void {
  const prototype = AssistantMessageComponent.prototype as any;
  prototype[PATCH]?.();
  const original = prototype.updateContent;
  // Pi 1.6 uses one native Markdown slot per text block and does not offer a public component hook here.
  if (typeof original !== "function" || "setExpanded" in prototype) return () => {};
  const states = new WeakMap<object, Map<number, WorkflowMarkdown>>();
  const owners = new Set<WeakRef<any>>();
  function updateContent(this: any, ...args: any[]): void {
    original.apply(this, args);
    if (!Array.isArray(this.markdownSlots) || !Array.isArray(this.contentContainer?.children)) return;
    let blocks = states.get(this);
    for (const [index, slot] of this.markdownSlots.entries()) {
      const markdown: NativeMarkdown = slot.markdown;
      if (slot.kind !== "text" || typeof markdown?.text !== "string" || !HAS_TAG.test(markdown.text)) continue;
      const children = this.contentContainer.children;
      const child = children.indexOf(markdown);
      if (child < 0) continue;
      if (!blocks) {
        states.set(this, blocks = new Map());
        owners.add(new WeakRef(this));
      }
      const block = blocks.get(index) ?? new WorkflowMarkdown(getTheme);
      blocks.set(index, block);
      block.update(markdown, this.isStreaming);
      children[child] = block;
    }
  }
  // Reuse Pi's existing expand-details shortcut in terminals without transcript mouse routing.
  function setExpanded(this: object, expanded: boolean): void {
    for (const block of states.get(this)?.values() ?? []) block.setExpanded(expanded);
  }
  const restore = () => {
    if (prototype.updateContent !== updateContent) return;
    prototype.updateContent = original;
    if (prototype.setExpanded === setExpanded) delete prototype.setExpanded;
    delete prototype[PATCH];
    for (const ref of owners) {
      const owner = ref.deref();
      if (owner?.lastMessage) original.call(owner, owner.lastMessage, owner.isStreaming);
    }
    owners.clear();
  };
  prototype.updateContent = updateContent;
  prototype.setExpanded = setExpanded;
  prototype[PATCH] = restore;
  return restore;
}
