import { UI_COLORS } from "./colors.ts";
import { Markdown, Text, stripTerminalSequences } from "@earendil-works/pi-tui";
import { decorateCodeFenceLanguage, languageIcon, numberRenderedMarkdownCode } from "./code-rendering.ts";
import { RoundedPanel } from "./panels.ts";
import { CollapsibleToolResultComponent } from "./collapsible.ts";
import { disclosure } from "./disclosure.ts";
import { compactPath } from "./code-rendering.ts";
import { toolIcon } from "./tool-summary.ts";

const SKILL_PATCH = Symbol.for("rabeez.pi.skill-cards");

/** Adapt Pi's skill component without changing skill messages or Markdown transforms. */
export function installSkillCards(SkillMessage: any, getTheme: () => any): () => void {
  const prototype = SkillMessage?.prototype;
  if (typeof prototype?.updateDisplay !== "function") return () => {};
  prototype[SKILL_PATCH]?.();
  const original = prototype.updateDisplay;
  const originals = new Map<any, any>();
  function updateDisplay(this: any) {
    original.call(this);
    const skill = this.skillBlock;
    const theme = getTheme();
    if (typeof skill?.name !== "string" || !theme) return;
    // The native expanded child is a MouseRegion around [label, Markdown].
    // Keep the Markdown (and its transforms) but replace the clickable shell.
    const markdown = this.children[0]?.child?.children?.[1];
    if (this.expanded && !(markdown instanceof Markdown)) return;
    if (!originals.has(this)) originals.set(this, this.bgFn);
    const plain = (text: string) => stripTerminalSequences(text).replace(/\s+/g, " ").trim();
    const title = (expanded: boolean) => `${theme.fg(UI_COLORS.secondary, disclosure(expanded))} ${theme.fg(UI_COLORS.muted, toolIcon("skill"))} ${theme.fg(UI_COLORS.secondary, theme.bold(`Skill / ${plain(skill.name)}`))}${theme.fg(UI_COLORS.muted, `  ${plain(compactPath(skill.location))}`)}`;
    const card = new CollapsibleToolResultComponent(title, () => markdown, theme);
    card.update(title, () => markdown, theme, this.expanded, 0);
    card.setToggleHandler((expanded) => this.setExpanded(expanded));
    this.setBgFn(undefined);
    this.clear();
    this.addChild(card);
  }
  const restore = () => {
    if (prototype.updateDisplay === updateDisplay) prototype.updateDisplay = original;
    for (const [instance, background] of originals) {
      instance.setBgFn(background);
      original.call(instance);
    }
    originals.clear();
    if (prototype[SKILL_PATCH] === restore) delete prototype[SKILL_PATCH];
  };
  prototype.updateDisplay = updateDisplay;
  prototype[SKILL_PATCH] = restore;
  return restore;
}

const COMPACTION_PATCH = Symbol.for("rabeez.pi.compaction-cards");

/** Reuse Pi's summary Markdown and expansion state; replace only its presentation. */
export function installCompactionCards(CompactionMessage: any, getTheme: () => any): () => void {
  const prototype = CompactionMessage?.prototype;
  if (typeof prototype?.updateDisplay !== "function") return () => {};
  prototype[COMPACTION_PATCH]?.();
  const original = prototype.updateDisplay;
  const backgrounds = new Map<any, any>();
  function updateDisplay(this: any) {
    original.call(this);
    const theme = getTheme();
    const tokens = this.message?.tokensBefore;
    const content = this.children[0]?.child?.children;
    if (!theme || !Number.isFinite(tokens) || !Array.isArray(content)) return;
    const markdown = content[2];
    if (this.expanded && !(markdown instanceof Markdown)) return;
    // The native Markdown instance is fresh. Drop its custom-message prose
    // override, but retain its theme, Markdown settings, and summary transform.
    if (this.expanded) Object.assign(markdown, { defaultTextStyle: undefined });
    if (!backgrounds.has(this)) backgrounds.set(this, this.bgFn);
    const count = `Compacted from ${tokens.toLocaleString()} tokens`;
    const title = (expanded: boolean) =>
      theme.fg(UI_COLORS.success, `${disclosure(expanded)} ${theme.bold("Compaction")}`) +
      (expanded ? "" : theme.fg(UI_COLORS.muted, `  ${count}`));
    const card = new CollapsibleToolResultComponent(title, () => markdown, theme);
    card.update(title, () => markdown, theme, this.expanded, 0);
    card.setToggleHandler((expanded) => this.setExpanded(expanded));
    this.setBgFn(undefined);
    this.clear();
    this.addChild(card);
  }
  const restore = () => {
    if (prototype.updateDisplay === updateDisplay) prototype.updateDisplay = original;
    for (const [instance, background] of backgrounds) {
      instance.setBgFn(background);
      original.call(instance);
    }
    backgrounds.clear();
    if (prototype[COMPACTION_PATCH] === restore) delete prototype[COMPACTION_PATCH];
  };
  prototype.updateDisplay = updateDisplay;
  prototype[COMPACTION_PATCH] = restore;
  return restore;
}

const MARKDOWN_PATCH = Symbol.for("rabeez.pi.markdown-line-numbers");
export { installUserMessageFrames } from "./user-messages.ts";

/** The only Markdown prototype hook; reversible and shared by every surface. */
export function installMarkdownLineNumbers(getTheme?: () => any): () => void {
  const prototype = Markdown.prototype as any;
  prototype[MARKDOWN_PATCH]?.restore?.();
  const original = prototype.renderToken;
  if (typeof original !== "function") return () => {};
  function patched(this: any, token: any, ...args: any[]): string[] {
    const rendered = original.call(this, token, ...args);
    if (!Array.isArray(rendered)) return rendered;
    if (token?.type === "heading") {
      // Hierarchy comes from typography/spacing, not visible Markdown syntax.
      return rendered.map((line: string) => line.replace(`${"#".repeat(token.depth)} `, ""));
    }
    if (token?.type !== "code") return rendered;
    const language = String(token.lang ?? "").trim();
    const plain = !language || /^(?:text|plaintext|txt|console|output)$/i.test(language);
    const indent = this.theme?.codeBlockIndent ?? "  ";
    const style = (text: string) => this.theme?.codeBlockBorder?.(text) ?? text;
    const decorated = decorateCodeFenceLanguage(rendered, language);
    const numbered = plain ? decorated : numberRenderedMarkdownCode(decorated, String(token.text ?? ""), indent, style);
    const theme = getTheme?.();
    const width = Number(args[0]);
    if (!theme || width < 10) return numbered;
    const count = String(token.text ?? "").split("\n").length;
    const body = numbered.slice(1, count + 1);
    const title = language ? theme.fg(UI_COLORS.primary, `${languageIcon(language)} ${language}`) : theme.fg(UI_COLORS.muted, "Text");
    const panel = new RoundedPanel(new Text(body.join("\n"), 0, 0), theme, title);
    return [...panel.render(width), ...numbered.slice(count + 2)];
  }
  const state = {
    restore() {
      if (prototype.renderToken === patched) prototype.renderToken = original;
      if (prototype[MARKDOWN_PATCH] === state) delete prototype[MARKDOWN_PATCH];
    },
  };
  prototype.renderToken = patched;
  prototype[MARKDOWN_PATCH] = state;
  return state.restore;
}

/** Supported display-only transform: one dull rule before an answer after tool work. */
export function answerSeparators() {
  const answers = new Set<string>();
  let hadTools = false;
  const observe = (message: any) => {
    if (message?.role === "user") hadTools = false;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) return;
    if (message.content.some((c: any) => c.type === "toolCall")) { hadTools = true; return; }
    const text = message.content.find((c: any) => c.type === "text" && c.text?.trim())?.text;
    if (text && hadTools) { answers.add(text.trim()); hadTools = false; }
  };
  return {
    observe,
    restore(branch: any[]) {
      answers.clear(); hadTools = false;
      for (const entry of branch) if (entry.type === "message") observe(entry.message);
    },
    transform(markdown: string, context: any): string {
      return context.messageType === "assistant" && answers.has(markdown.trim()) && !/^\s*(?:---|___|\*\*\*)\s*\n/.test(markdown)
        ? `---\n\n${markdown}` : markdown;
    },
  };
}

/** Duplicate suppression is derived from the active branch, never render order. */
export class DiagnosticNotices {
  private seen = new Map<string, string>();
  private duplicates = new Set<string>();
  private observed = new Set<string>();
  private key(message: any): string { return JSON.stringify([message.timestamp, message.details?.path, message.details, message.content]); }
  observe(message: any): void {
    if (message?.role !== "custom" || message.customType !== "pi-lsp-diagnostics" || message.timestamp === undefined) return;
    const path = message.details?.path;
    if (typeof path !== "string") return;
    const key = this.key(message);
    if (this.observed.has(key)) return;
    this.observed.add(key);
    const { toolCallId: _toolCallId, ...snapshot } = message.details;
    const fingerprint = JSON.stringify([snapshot, message.content]);
    if (this.seen.get(path) === fingerprint) this.duplicates.add(key);
    this.seen.set(path, fingerprint);
  }
  restore(branch: any[]): void {
    this.seen.clear(); this.duplicates.clear(); this.observed.clear();
    for (const entry of branch) if (entry.type === "message") this.observe(entry.message);
  }
  isDuplicate(message: any): boolean { return this.duplicates.has(this.key(message)); }
}
