import { basename } from "node:path";
import {
  Markdown,
  Text,
  TruncatedText,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { dispatchMouseEvent } from "@earendil-works/pi-tui/dist/tui.js";
import {
  highlightCode,
} from "@earendil-works/pi-coding-agent";
import { readAppearanceSync, updateAppearanceSync } from "../lib/config/appearance.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import { isSubagentRole, SUBAGENT_ROLES } from "../lib/subagents/roles.ts";
import { CollapsibleToolResultComponent } from "../lib/visual-polish/collapsible.ts";
import {
  compactPath,
  decorateCodeFenceLanguage,
  numberRenderedMarkdownCode,
  numberedNewFileResult,
  numberedReadResult,
} from "../lib/visual-polish/code-rendering.ts";
import {
  fitFooterLine,
  footerLayout,
  footerSections,
  modeCapsule,
} from "../lib/visual-polish/footer.ts";

export { DEFAULT_APPEARANCE } from "../lib/config/appearance.ts";
export type { AppearanceConfig } from "../lib/config/appearance.ts";
export { CollapsibleToolResultComponent } from "../lib/visual-polish/collapsible.ts";
export {
  decorateCodeFenceLanguage,
  languageIcon,
  numberCodeLines,
  numberedNewFileResult,
  numberedReadResult,
  numberRenderedMarkdownCode,
} from "../lib/visual-polish/code-rendering.ts";
export { fitFooterLine, footerLayout, footerSections, modeCapsule } from "../lib/visual-polish/footer.ts";

const SIDEBAR_MIN_WIDTH = 121;
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
const MARKDOWN_LINE_NUMBER_PATCH = Symbol.for("rabeez.pi.markdown-line-numbers");
const QUEUED_MESSAGE_COLOR_PATCH = Symbol.for("rabeez.pi.queued-message-colors");
const SCROLL_TO_END_PILL_PATCH = Symbol.for("rabeez.pi.scroll-to-end-pill");
const COLLAPSED_TOOL_RESULT_LINES = 8;


const COMPACT_TOOL_NAMES = new Set([
  "read",
  "grep",
  "find",
  "ls",
  "tool_search",
  "lsp_diagnostics",
  "lsp_hover",
  "lsp_definition",
  "lsp_references",
  "lsp_symbols",
  "session_search",
  "session_list",
  "session_read",
]);

function cleanText(text: string): string {
  return text.replace(ANSI, "").replace(/\r/g, "").trim();
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

export function toolDisplayName(toolName: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (mcp) return `${mcp[1]} / ${mcp[2].replaceAll("_", " ")}`;
  if (toolName.startsWith("lsp_")) return `LSP ${toolName.slice(4).replaceAll("_", " ")}`;
  if (toolName.startsWith("session_")) return `Session ${toolName.slice(8).replaceAll("_", " ")}`;
  if (toolName === "tool_search") return "Tool search";
  return toolName.charAt(0).toUpperCase() + toolName.slice(1).replaceAll("_", " ");
}

export function formatToolArguments(toolName: string, input: unknown): string {
  const args = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const path = stringValue(args.path) ?? stringValue(args.filePath) ?? stringValue(args.file);

  if (toolName === "read") {
    const range = args.offset || args.limit
      ? `:${String(args.offset ?? 1)}–${args.limit ? Number(args.offset ?? 1) + Number(args.limit) - 1 : "end"}`
      : "";
    return path ? `${compactPath(path)}${range}` : "";
  }
  if (toolName === "grep") {
    const pattern = stringValue(args.pattern) ?? stringValue(args.query) ?? "";
    return [`“${pattern}”`, path && compactPath(path)].filter(Boolean).join(" · ");
  }
  if (toolName === "find") {
    const pattern = stringValue(args.pattern) ?? stringValue(args.glob) ?? "";
    return [pattern, path && compactPath(path)].filter(Boolean).join(" · ");
  }
  if (toolName === "ls") return path ? compactPath(path) : ".";
  if (toolName === "todo") {
    const todos = Array.isArray(args.todos) ? args.todos : [];
    return `${todos.length} item${todos.length === 1 ? "" : "s"}`;
  }

  const preferred = ["query", "symbol", "name", "table", "column", "issueIdOrKey", "url"];
  const values = preferred.flatMap((key) => {
    const value = stringValue(args[key]);
    return value ? [value] : [];
  });
  if (path) values.push(compactPath(path));
  if (values.length > 0) return values.slice(0, 2).join(" · ");

  return Object.values(args).flatMap((value) => {
    const text = stringValue(value);
    return text ? [text] : [];
  }).slice(0, 2).join(" · ");
}

function resultText(result: any): string {
  if (!Array.isArray(result?.content)) return "";
  return cleanText(result.content.flatMap((part: any) => part?.type === "text" ? [part.text] : []).join("\n"));
}

function rawResultText(result: any): string {
  if (!Array.isArray(result?.content)) return "";
  return result.content.flatMap((part: any) => part?.type === "text" ? [String(part.text ?? "")] : []).join("\n").replace(/\r/g, "");
}

export function installMarkdownLineNumbers(): () => void {
  const prototype = Markdown.prototype as any;
  prototype[MARKDOWN_LINE_NUMBER_PATCH]?.restore?.();
  const original = prototype.renderToken;
  if (typeof original !== "function") return () => {};

  function patched(this: any, token: any, ...args: any[]): string[] {
    const rendered = original.call(this, token, ...args);
    if (token?.type !== "code" || !Array.isArray(rendered)) return rendered;
    const indent = this.theme?.codeBlockIndent ?? "  ";
    const style = (text: string) => this.theme?.codeBlockBorder?.(text) ?? text;
    const decorated = decorateCodeFenceLanguage(rendered, String(token.lang ?? ""));
    return numberRenderedMarkdownCode(decorated, String(token.text ?? ""), indent, style);
  }

  const state = {
    restore() {
      if (prototype.renderToken === patched) prototype.renderToken = original;
      if (prototype[MARKDOWN_LINE_NUMBER_PATCH] === state) delete prototype[MARKDOWN_LINE_NUMBER_PATCH];
    },
  };
  prototype.renderToken = patched;
  prototype[MARKDOWN_LINE_NUMBER_PATCH] = state;
  return state.restore;
}

export function summarizeToolResult(toolName: string, result: any, isError: boolean): string {
  const output = resultText(result);
  if (isError) return output.split("\n").find(Boolean) || "Failed";
  if (!output) return "Done";
  if (toolName === "todo") return output.split("\n")[0];

  const lines = output.split("\n").filter(Boolean).length;
  if (toolName === "read") return `${lines} line${lines === 1 ? "" : "s"}`;
  if (/^(grep|find|ls|tool_search|lsp_|session_)/.test(toolName)) {
    return `${lines} result line${lines === 1 ? "" : "s"}`;
  }
  const first = output.split("\n")[0];
  return first.length <= 100 ? first : `${first.slice(0, 99)}…`;
}

class EmptyComponent {
  render(): string[] { return []; }
  invalidate(): void {}
}

class OneLineComponent {
  private readonly text: string;
  constructor(text: string) { this.text = text; }
  render(width: number): string[] { return [truncateToWidth(this.text, Math.max(1, width), "…")]; }
  invalidate(): void {}
}

export function createCompactToolRenderers(toolName: string): any {
  return {
    renderShell: "self",
    renderCall(args: any, theme: any, context: any) {
      if (!context.isPartial) return new EmptyComponent();
      const label = theme.bold(toolDisplayName(toolName));
      const detail = formatToolArguments(toolName, args);
      const line = `  ${theme.fg("warning", "◐")} ${theme.fg("toolTitle", label)}${detail ? theme.fg("muted", `  ${detail}`) : ""}`;
      return new OneLineComponent(line);
    },
    renderResult(result: any, options: any, theme: any, context: any) {
      if (options.isPartial) return new EmptyComponent();
      const failed = Boolean(context.isError);
      const icon = theme.fg(failed ? "error" : "success", failed ? "✕" : "✓");
      const label = theme.bold(toolDisplayName(toolName));
      const detail = formatToolArguments(toolName, context.args);
      const summary = summarizeToolResult(toolName, result, failed);
      let line = `  ${icon} ${theme.fg("toolTitle", label)}`;
      if (detail) line += theme.fg("muted", `  ${detail}`);
      line += theme.fg(failed ? "error" : "dim", `  · ${summary}`);

      if (!options.expanded) return new OneLineComponent(line);
      const output = resultText(result);
      return new Text(output ? `${line}\n${theme.fg("toolOutput", output)}` : line, 0, 0);
    },
  };
}

export function highlightedBashCall(args: any, theme: any): any | undefined {
  const command = typeof args?.command === "string" ? args.command : "";
  if (!command) return undefined;
  let lines: string[];
  try {
    lines = highlightCode(command, "bash");
  } catch {
    lines = command.split("\n").map((line: string) => theme.fg("toolOutput", line));
  }
  const prompt = theme.fg("toolTitle", theme.bold("$"));
  return new Text(lines.map((line, index) => `${index === 0 ? `${prompt} ` : "  "}${line}`).join("\n"), 0, 0);
}

export function activityMessage(
  theme: any,
  label: string,
  level: string,
  elapsedSeconds: number,
  interruptConfirm = false,
): string {
  const hint = theme.fg(interruptConfirm ? "warning" : "dim", interruptConfirm ? "esc again" : "esc interrupt");
  return `${label} · ${level} · ${elapsedSeconds}s · ${hint}`;
}

export function installScrollToEndPill(tui: any, theme: any): () => void {
  tui[SCROLL_TO_END_PILL_PATCH]?.restore?.();
  const original = tui.scrollToEndIndicator;
  if (typeof original !== "function") return () => {};

  const pill = () => {
    const label = stripTerminalSequences(String(original.call(tui))).trim();
    const token = "thinkingMedium";
    return `${theme.fg(token, "")}${theme.style(` ${label} `, {
      fg: theme.colors.userMessageBg,
      bg: theme.colors[token],
      bold: true,
    })}${theme.fg(token, "")}`;
  };
  const state = {
    restore() {
      if (tui.scrollToEndIndicator === pill) tui.scrollToEndIndicator = original;
      if (tui[SCROLL_TO_END_PILL_PATCH] === state) delete tui[SCROLL_TO_END_PILL_PATCH];
    },
  };
  tui.scrollToEndIndicator = pill;
  tui[SCROLL_TO_END_PILL_PATCH] = state;
  return state.restore;
}

export function colorizeSubagentRoles(text: string, theme: any): string {
  return SUBAGENT_ROLES.reduce(
    (rendered, role) => rendered.replace(new RegExp(`\\b${role.id}\\b`, "g"), (name) => theme.fg(role.colorToken, name)),
    text,
  );
}

export function withToolTitleColor(theme: any, token: "warning" | "success" | "error"): any {
  return new Proxy(theme, {
    get(target, property, receiver) {
      if (property === "fg") {
        return (color: string, text: string) => target.fg(
          color === "toolTitle" ? token : /\b(?:expand|collapse)\b/i.test(text) ? "accent" : color,
          text,
        );
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

class SubagentActivityComponent {
  inner: any;
  private theme: any;

  constructor(inner: any, theme: any) {
    this.inner = inner;
    this.theme = theme;
  }

  update(inner: any, theme: any): void {
    this.inner = inner;
    this.theme = theme;
  }

  render(width: number): string[] {
    return (this.inner?.render?.(width) ?? []).map((line: string) => colorizeSubagentRoles(line, this.theme));
  }

  handleInput(data: string): unknown { return this.inner?.handleInput?.(data); }
  handleMouse(event: any): unknown { return this.inner ? dispatchMouseEvent(this.inner, event) : undefined; }
  invalidate(): void { this.inner?.invalidate?.(); }
}

export function installQueuedMessageColors(theme: any): () => void {
  const prototype = TruncatedText.prototype as any;
  prototype[QUEUED_MESSAGE_COLOR_PATCH]?.restore?.();
  const original = prototype.render;

  function patched(this: any, width: number): string[] {
    const lines = original.call(this, width);
    const plain = stripTerminalSequences(String(this.text ?? ""));
    const match = /^(Steering|Follow-up):\s*(.*)$/.exec(plain);
    if (!match || lines.length === 0) return lines;
    const label = theme.bold(theme.fg("accent", `${match[1]}:`));
    const content = match[2] ? ` ${theme.fg("muted", match[2])}` : "";
    const rendered = truncateToWidth(` ${label}${content}`, Math.max(1, width), "…");
    lines[0] = rendered + " ".repeat(Math.max(0, width - visibleWidth(rendered)));
    return lines;
  }

  const state = {
    restore() {
      if (prototype.render === patched) prototype.render = original;
      if (prototype[QUEUED_MESSAGE_COLOR_PATCH] === state) delete prototype[QUEUED_MESSAGE_COLOR_PATCH];
    },
  };
  prototype.render = patched;
  prototype[QUEUED_MESSAGE_COLOR_PATCH] = state;
  return state.restore;
}

export type ToolResultPolicy = "collapse" | "expanded" | "native";

export function toolResultPolicy(_toolName: string): ToolResultPolicy {
  return "collapse";
}

function hasImageResult(result: any): boolean {
  return Array.isArray(result?.content) && result.content.some((part: any) => part?.type === "image");
}

export function decorateToolResultRenderer(
  renderer: any,
  policy: ToolResultPolicy = "collapse",
  maxLines = COLLAPSED_TOOL_RESULT_LINES,
): any {
  const source = renderer ?? {};
  const renderResult = typeof source.renderResult === "function"
    ? source.renderResult.bind(source)
    : (result: any, _options: any, theme: any) => new Text(theme.fg("toolOutput", rawResultText(result)), 0, 0);
  const decorated = {
    ...source,
    renderResult(result: any, options: any, theme: any, context: any) {
      const statusTheme = withToolTitleColor(theme, context.isError ? "error" : "success");
      if (policy !== "collapse" || hasImageResult(result)) {
        return renderResult(
          result,
          policy === "expanded" ? { ...options, expanded: true } : options,
          statusTheme,
          context,
        );
      }
      const previous = context.lastComponent instanceof CollapsibleToolResultComponent
        ? context.lastComponent
        : undefined;
      const inner = renderResult(result, { ...options, expanded: true }, statusTheme, {
        ...context,
        lastComponent: previous?.inner ?? context.lastComponent,
      });
      const component = previous ?? new CollapsibleToolResultComponent(inner, theme, maxLines);
      component.update(inner, theme, options.expanded === true, maxLines);
      return component;
    },
  };
  if (typeof source.renderCall === "function") {
    decorated.renderCall = (args: any, theme: any, context: any) => (
      source.renderCall.call(source, args, withToolTitleColor(theme, "warning"), context)
    );
  }
  return decorated;
}

export function renderLspDiagnosticNotice(message: any, options: any, theme: any): any {
  const summary = typeof message?.details?.summary === "string"
    ? message.details.summary
    : typeof message?.content === "string" ? message.content : "";
  const path = typeof message?.details?.path === "string" ? compactPath(message.details.path) : "";
  const header = `${theme.fg("toolTitle", theme.bold("LSP diagnostics"))}${path ? theme.fg("muted", `  ${path}`) : ""}`;
  const inner = new Text(summary.trim() ? `${header}\n${theme.fg("toolOutput", summary)}` : header, 0, 0);
  const component = new CollapsibleToolResultComponent(inner, theme, COLLAPSED_TOOL_RESULT_LINES);
  component.update(inner, theme, options?.expanded === true, COLLAPSED_TOOL_RESULT_LINES);
  return component;
}

function formatContext(ctx: any): string {
  const usage = ctx.getContextUsage?.();
  return typeof usage?.percent === "number" ? `${Math.round(usage.percent)}% ctx` : "ctx —";
}

function formatCwd(cwd: string): string {
  const compact = compactPath(cwd);
  const parent = compact.slice(0, compact.lastIndexOf("/"));
  return parent === "~" ? compact : basename(compact) || compact;
}

function sidebarVisible(columns: number, mode: "auto" | "show" | "hide"): boolean {
  if (mode === "show") return true;
  if (mode === "hide") return false;
  return columns >= SIDEBAR_MIN_WIDTH;
}

export default function visualPolish(pi: any): void {
  let config = readAppearanceSync();
  let activeCtx: any = null;
  let activityTimer: ReturnType<typeof setInterval> | null = null;
  let activityStartedAt = 0;
  let lastUpdateAt = 0;
  let phase: "Reasoning" | "Streaming" = "Reasoning";
  let sidebarMode: "auto" | "show" | "hide" = "auto";
  let planEnabled = false;
  let autoApproveEnabled = false;
  let controlHint: "interrupt-confirm" | "exit-confirm" | null = null;
  let preferredRole = config.subagentRole;
  let footerTui: any = null;
  let unsubscribeSidebar: (() => void) | null = null;
  let restoreMarkdownLineNumbers: (() => void) | null = null;
  let restoreQueuedMessageColors: (() => void) | null = null;

  const stopActivity = () => {
    if (activityTimer) clearInterval(activityTimer);
    activityTimer = null;
    activeCtx?.ui?.setWorkingMessage?.();
  };

  const updateActivity = () => {
    if (!activeCtx || !config.activityIndicator || activityStartedAt === 0) return;
    const now = Date.now();
    const quietSeconds = Math.floor((now - lastUpdateAt) / 1000);
    const elapsedSeconds = Math.floor((now - activityStartedAt) / 1000);
    const level = pi.getThinkingLevel?.() ?? "medium";
    const state = quietSeconds >= 30 ? "stalled" : quietSeconds >= 10 ? "waiting" : "active";
    const token = state === "stalled" ? "error" : state === "waiting" ? "warning" : phase === "Streaming" ? "success" : "accent";
    const frames = ["◐", "◓", "◑", "◒"].map((frame) => activeCtx.ui.theme.fg(token, frame));
    activeCtx.ui.setWorkingIndicator({ frames, intervalMs: 120 });
    const label = state === "stalled" ? "Possible stall" : state === "waiting" ? "Waiting" : phase;
    activeCtx.ui.setWorkingMessage(activityMessage(
      activeCtx.ui.theme,
      label,
      level,
      elapsedSeconds,
      controlHint === "interrupt-confirm",
    ));
  };

  const applyThinkingLabel = (ctx: any) => {
    if (!config.activityIndicator) {
      ctx.ui.setHiddenThinkingLabel();
      ctx.ui.setWorkingIndicator();
      return;
    }
    ctx.ui.setHiddenThinkingLabel(`Reasoning hidden · ${pi.getThinkingLevel?.() ?? "medium"}`);
  };

  const installFooter = (ctx: any) => {
    if (!config.responsiveFooter) {
      ctx.ui.setFooter(undefined);
      return;
    }
    ctx.ui.setFooter((tui: any, theme: any, footerData: any) => {
      const unsubscribeBranch = footerData.onBranchChange(() => tui.requestRender());
      const restoreScrollToEndPill = installScrollToEndPill(tui, theme);
      footerTui = tui;
      const openFleet = () => {
        if (!ctx.isIdle?.()) {
          ctx.ui.notify("Use FleetView's arrow keys while a parent turn is running", "info");
          return;
        }
        pi.sendUserMessage("/subagents-fleet", { expandPromptTemplates: true });
      };
      return {
        dispose() {
          unsubscribeBranch();
          restoreScrollToEndPill();
          if (footerTui === tui) footerTui = null;
        },
        invalidate() {},
        handleMouse(event: any) {
          if (event?.type !== "click" || event?.button !== "left") return undefined;
          const modeWidth = visibleWidth(modeCapsule(theme, planEnabled));
          const sectionsWidth = visibleWidth(footerSections(theme, planEnabled, preferredRole));
          if (event.x < modeWidth) {
            pi.events?.emit?.(EVENTS.planToggle, { ctx });
            return { handled: true, render: true };
          }
          if (event.x < sectionsWidth) {
            openFleet();
            return { handled: true, render: true };
          }
          return undefined;
        },
        render(width: number): string[] {
          const rawWidth = process.stdout.columns ?? width;
          const sidebarIsVisible = sidebarVisible(rawWidth, sidebarMode);
          const compact = rawWidth < SIDEBAR_MIN_WIDTH;
          const branch = footerData.getGitBranch?.();
          const extensionStatuses = [...(footerData.getExtensionStatuses?.()?.values?.() ?? [])]
            .filter((status) => status && status !== "AUTO-APPROVE");
          const statuses = extensionStatuses.join(theme.fg("dim", " · "));
          const autoApproveIndicator = autoApproveEnabled ? theme.fg("warning", "󱐋") : "";
          const controlIndicator = controlHint === "exit-confirm"
            ? theme.fg("error", "ctrl+c again to exit")
            : "";
          const provider = ctx.model?.provider ?? "no-provider";
          const model = ctx.model?.id ?? "no-model";
          const thinking = pi.getThinkingLevel?.() ?? "off";
          const mode = footerSections(theme, planEnabled, preferredRole);
          const location = `${theme.fg("border", formatCwd(ctx.cwd))}${branch ? theme.fg("muted", ` (${branch})`) : ""}`;
          const context = formatContext(ctx);
          const contextToken = context.startsWith("9") || context === "100% ctx" ? "error" : context.match(/^(7[5-9]|8)/) ? "warning" : "muted";
          const layout = footerLayout(theme, {
            compact,
            sidebarVisible: sidebarIsVisible,
            mode,
            location,
            statuses,
            autoApproveIndicator,
            controlIndicator,
            context,
            contextToken,
            provider,
            model,
            thinking,
          });
          return [fitFooterLine(layout.left, layout.right, width)];
        },
      };
    });
  };

  pi.events?.on?.(EVENTS.planMode, (event: any) => {
    planEnabled = event?.enabled === true;
    footerTui?.requestRender?.();
  });

  pi.events?.on?.(EVENTS.subagentRole, (event: any) => {
    if (!isSubagentRole(event?.role)) return;
    preferredRole = event.role;
    config.subagentRole = event.role;
    footerTui?.requestRender?.();
  });

  pi.events?.on?.(EVENTS.autoApprove, (event: any) => {
    autoApproveEnabled = event?.enabled === true;
    footerTui?.requestRender?.();
  });

  pi.events?.on?.(EVENTS.editorControlHint, (event: any) => {
    controlHint = event?.kind === "interrupt-confirm" || event?.kind === "exit-confirm" ? event.kind : null;
    updateActivity();
    footerTui?.requestRender?.();
  });

  pi.registerToolRenderer((toolName: string, next: () => any) => {
    const downstream = next();
    if (toolName === "subagent") {
      const renderer = {
        ...downstream,
        renderCall(args: any, theme: any, context: any) {
          const previous = context.lastComponent instanceof SubagentActivityComponent
            ? context.lastComponent
            : undefined;
          const inner = downstream?.renderCall?.(args, theme, {
            ...context,
            lastComponent: previous?.inner ?? context.lastComponent,
          });
          const component = previous ?? new SubagentActivityComponent(inner, theme);
          component.update(inner, theme);
          return component;
        },
        renderResult(result: any, options: any, theme: any, context: any) {
          const previous = context.lastComponent instanceof SubagentActivityComponent
            ? context.lastComponent
            : undefined;
          const inner = downstream?.renderResult?.(result, options, theme, {
            ...context,
            lastComponent: previous?.inner ?? context.lastComponent,
          });
          const component = previous ?? new SubagentActivityComponent(inner, theme);
          component.update(inner, theme);
          return component;
        },
      };
      return decorateToolResultRenderer(renderer, toolResultPolicy(toolName));
    }
    const compact = config.compactTools && (COMPACT_TOOL_NAMES.has(toolName) || toolName.startsWith("mcp__"));
    const base = compact ? createCompactToolRenderers(toolName) : downstream;

    if (toolName === "bash") {
      return decorateToolResultRenderer({
        ...downstream,
        renderCall(args: any, theme: any, context: any) {
          return highlightedBashCall(args, theme) ?? downstream?.renderCall?.(args, theme, context) ?? new EmptyComponent();
        },
      }, toolResultPolicy(toolName));
    }

    if (toolName === "read") {
      return decorateToolResultRenderer({
        ...base,
        renderResult(result: any, options: any, theme: any, context: any) {
          if (options.expanded && !options.isPartial) {
            const numbered = numberedReadResult(result, theme, context, compact);
            if (numbered) return numbered;
          }
          return base?.renderResult?.(result, options, theme, context) ?? new EmptyComponent();
        },
      }, toolResultPolicy(toolName));
    }

    if (toolName === "write" || toolName === "apply_patch") {
      return decorateToolResultRenderer({
        ...downstream,
        renderResult(result: any, options: any, theme: any, context: any) {
          if (!options.isPartial && !context.isError) {
            const numbered = numberedNewFileResult(toolName, result, theme);
            if (numbered) return numbered;
          }
          return downstream?.renderResult?.(result, { ...options, expanded: true }, theme, context) ?? new EmptyComponent();
        },
      }, toolResultPolicy(toolName));
    }

    return decorateToolResultRenderer(base, toolResultPolicy(toolName));
  });

  pi.registerMessageRenderer?.("pi-lsp-diagnostics", renderLspDiagnosticNotice);

  pi.on("session_start", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    activeCtx = ctx;
    restoreMarkdownLineNumbers?.();
    restoreMarkdownLineNumbers = installMarkdownLineNumbers();
    restoreQueuedMessageColors?.();
    restoreQueuedMessageColors = installQueuedMessageColors(ctx.ui.theme);
    applyThinkingLabel(ctx);
    installFooter(ctx);
    unsubscribeSidebar?.();
    unsubscribeSidebar = pi.events?.on?.(EVENTS.sidebarMode, (event: any) => {
      if (event?.mode === "auto" || event?.mode === "show" || event?.mode === "hide") sidebarMode = event.mode;
    }) ?? null;
  });

  pi.on("agent_start", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui" || !config.activityIndicator) return;
    activeCtx = ctx;
    activityStartedAt = Date.now();
    controlHint = null;
    lastUpdateAt = activityStartedAt;
    phase = "Reasoning";
    if (activityTimer) clearInterval(activityTimer);
    activityTimer = setInterval(updateActivity, 1000);
    updateActivity();
  });

  pi.on("message_update", (event: any) => {
    if (!activityStartedAt) return;
    lastUpdateAt = Date.now();
    const type = String(event?.assistantMessageEvent?.type ?? "").toLowerCase();
    if (type.includes("text")) phase = "Streaming";
    else if (type.includes("think") || type.includes("reason")) phase = "Reasoning";
    updateActivity();
  });

  pi.on("thinking_level_select", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    activeCtx = ctx;
    applyThinkingLabel(ctx);
    updateActivity();
  });

  pi.on("agent_settled", () => {
    stopActivity();
    activityStartedAt = 0;
    controlHint = null;
    footerTui?.requestRender?.();
  });

  pi.on("session_shutdown", () => {
    stopActivity();
    unsubscribeSidebar?.();
    unsubscribeSidebar = null;
    restoreMarkdownLineNumbers?.();
    restoreMarkdownLineNumbers = null;
    restoreQueuedMessageColors?.();
    restoreQueuedMessageColors = null;
    footerTui = null;
    activeCtx = null;
  });

  pi.registerCommand("appearance", {
    description: "Configure compact Pi rendering",
    handler: async (_args: string, ctx: any) => {
      while (true) {
        const selected = await ctx.ui.select("Appearance", [
          `Compact tools: ${config.compactTools ? "on" : "off"}`,
          `Activity indicator: ${config.activityIndicator ? "on" : "off"}`,
          `Responsive footer: ${config.responsiveFooter ? "on" : "off"}`,
          "Close",
        ]);
        if (!selected || selected === "Close") return;
        if (selected.startsWith("Compact tools")) config.compactTools = !config.compactTools;
        if (selected.startsWith("Activity indicator")) config.activityIndicator = !config.activityIndicator;
        if (selected.startsWith("Responsive footer")) config.responsiveFooter = !config.responsiveFooter;
        config = updateAppearanceSync((current) => ({
          ...current,
          compactTools: config.compactTools,
          activityIndicator: config.activityIndicator,
          responsiveFooter: config.responsiveFooter,
        }));
        if (!config.activityIndicator) stopActivity();
        applyThinkingLabel(ctx);
        installFooter(ctx);
        ctx.ui.notify("Appearance updated", "info");
      }
    },
  });
}
