import { disclosure } from "./disclosure.ts";
import { UI_COLORS } from "./colors.ts";
import { diffCountText, diffHeadingColors, wrappedToolDiff } from "./diff-colors.ts";
import { Container, Text, stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { cleanToolText, enrichToolOutput, shellCommandLines, toolArguments, toolCode, toolOutput } from "./tool-content.ts";
import { CollapsibleToolResultComponent } from "./collapsible.ts";
import { numberedNewFileResult, numberedReadResult, wrapFileLine } from "./code-rendering.ts";
import { diagnosticHeading, diagnosticText } from "./diagnostics.ts";
import { subagentAssignments } from "./subagent-assignments.ts";
export { renderLspDiagnosticNotice } from "./diagnostics.ts";
import { formatToolArguments, isSubagentTool, rawResultText, summarizeToolResult, toolDisplayName, toolIcon } from "./tool-summary.ts";

export { formatToolArguments, summarizeToolResult, toolDisplayName } from "./tool-summary.ts";
export { CollapsibleToolResultComponent } from "./collapsible.ts";

export class EmptyComponent {
  render(): string[] { return []; }
  invalidate(): void {}
}

class OneLineComponent {
  private text: string | ((width: number) => string);
  constructor(text: string | ((width: number) => string)) { this.text = text; }
  render(width: number): string[] { return [truncateToWidth(typeof this.text === "string" ? this.text : this.text(width), Math.max(1, width), "…")]; }
  invalidate(): void {}
}

export function highlightedBashCall(args: any, theme: any): any | undefined {
  const command = typeof args?.command === "string" ? args.command : "";
  if (!command) return undefined;
  const lines = shellCommandLines(command, theme);
  return {
    render(width: number) {
      const gutter = width >= 6 ? 2 : 0;
      return lines.flatMap((line, i) => wrapFileLine(line, width - gutter).map((row, j) =>
        (gutter ? i === 0 && j === 0 ? theme.fg("syntaxOperator", "$ ") : "  " : "") + row));
    },
    invalidate() {},
  };
}

function longToolPaths(args: any, theme: any) {
  const paths = [...new Set<string>([args?.path, args?.file_path,
    ...(Array.isArray(args?.changes) ? args.changes.flatMap((change: any) => [change?.path, change?.movePath]) : []),
  ].filter((value): value is string => typeof value === "string" && value !== "").map(cleanToolText))];
  return {
    render(width: number) {
      return paths.flatMap(path => visibleWidth(path) + 16 <= width ? [] : [
        theme.fg(UI_COLORS.muted, "Path"),
        ...path.split("\n").flatMap(line => wrapFileLine(theme.fg(UI_COLORS.output, line), width)),
      ]);
    },
    invalidate() {},
  };
}

/** Kept for other local renderers: titles stay neutral; disclosure hints use Mauve. */
export function withToolTitleColor(theme: any, _status?: string): any {
  return new Proxy(theme, {
    get(target, property, receiver) {
      if (property === "fg") return (token: string, text: string) => target.fg(/\b(?:expand|collapse)\b/i.test(text) ? UI_COLORS.secondary : token, text);
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

const WAITING_GLYPH = " ";

function toolSummary(name: string, args: any, result: any, context: any, theme: any, expanded: boolean, pending = false, width = 100): string {
  if (name === "lsp_diagnostics" && !pending) return diagnosticHeading(rawResultText(result), theme, expanded, args?.path, Boolean(context?.isError));
  const chevron = pending ? theme.fg(UI_COLORS.primary, WAITING_GLYPH) : `${theme.fg(UI_COLORS.secondary, disclosure(expanded))} `;
  const failed = Boolean(context?.isError);
  const skill = name === "read" && typeof args?.path === "string" ? /(?:^|\/)([^/]+)\/SKILL\.md$/.exec(args.path) : null;
  const icon = theme.fg(UI_COLORS.muted, toolIcon(skill ? "skill" : name));
  const label = skill ? `Skill / ${stripTerminalSequences(skill[1]!).replace(/\s+/g, " ")}` : name === "todo" && pending ? "Updating todo list" : name === "todo" && failed ? "Todo update failed" : toolDisplayName(name);
  const title = `${chevron}${icon} ${theme.fg(!pending || skill || name.startsWith("mcp__") ? UI_COLORS.secondary : UI_COLORS.heading, theme.bold(label))}`;
  const summary = (pending ? "" : summarizeToolResult(name, result, failed, args)).replace(/\s+/g, " ").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").trim();
  const token = failed ? UI_COLORS.error : /\b(?:failed|FAIL)\b/.test(summary) ? UI_COLORS.warning : UI_COLORS.muted;
  const status = failed ? theme.fg(UI_COLORS.error, " ✕") : "";
  const duration = name !== "todo" && typeof context?.durationMs === "number" && context.durationMs >= 1000 ? ` · ${(context.durationMs / 1000).toFixed(1)}s` : "";
  const budget = Math.max(0, width - visibleWidth(title + status) - 3);
  const outcome = truncateToWidth(summary, Math.max(1, budget), "…");
  const argumentWidth = Math.min(54, Math.max(0, budget - visibleWidth(outcome + duration) - 2));
  let argument = "";
  if (argumentWidth >= 4) {
    if (name === "bash") {
      // The body already shows the full command when open. Bound highlighting work while arguments stream.
      const preview = !expanded && typeof args?.command === "string" ? /^[^\r\n]{0,512}/.exec(args.command)?.[0].trim() : "";
      if (preview) argument = `  ${truncateToWidth(shellCommandLines(preview, theme)[0], argumentWidth, "…")}`;
    } else {
      const detail = formatToolArguments(name, args).replace(/\s+/g, " ");
      if (detail) argument = `  ${theme.fg(UI_COLORS.muted, truncateToWidth(detail, argumentWidth, "…"))}`;
    }
  }
  const isDiff = !failed && ["edit", "write", "apply_patch"].includes(name) && /^(?:\+\d+(?:\s+[−-]\d+)?|[−-]\d+)$/.test(outcome);
  const styledOutcome = isDiff ? diffCountText(outcome, theme) : theme.fg(token, outcome);
  return `${title}${argument}${status}${outcome ? theme.fg(UI_COLORS.muted, " · ") + styledOutcome : ""}${duration ? theme.fg(UI_COLORS.subtle, duration) : ""}`;
}

export type ToolResultPolicy = "collapse" | "expanded" | "native";
export function toolResultPolicy(_name: string): ToolResultPolicy { return "collapse"; }

/** One summary row; no tool execution, payload transformation, or hidden siblings. */
export function decorateToolResultRenderer(renderer: any, policy: ToolResultPolicy = "collapse", toolName = "tool"): any {
  const source = renderer ?? {};
  const isSubagent = isSubagentTool(toolName);
  const isLaunch = (args: any) => toolName === "subagent_launch" || (toolName === "subagent" && !args?.action);
  const inputs = (args: any, theme: any) => toolArguments(toolName, args, theme);
  const pendingCard = (args: any, context: any, theme: any, result?: any) => {
    const summary = (expanded: boolean, width?: number) => toolSummary(toolName, args, undefined, context, theme, expanded, true, width);
    const body = () => {
      const container = new Container();
      const command = toolName === "bash" ? highlightedBashCall(args, theme) : undefined;
      const assignments = isLaunch(args) ? subagentAssignments(toolName, args, result?.details, theme) : undefined;
      container.addChild(command ?? assignments ?? inputs(args, theme));
      const progress = toolName === "bash" ? rawResultText(result) : rawResultText(result).trim();
      if (progress) container.addChild(toolOutput(toolName, progress, theme, result?.details));
      return container;
    };
    const global = context.expanded === true;
    const view = context.state?.[PENDING_CARD] ?? { card: new CollapsibleToolResultComponent(summary, body, theme), expanded: global, global };
    if (view.global !== global) view.expanded = view.global = global;
    const { card } = view;
    card.update(summary, body, theme, view.expanded, context.outputPad ?? 1);
    card.setToggleHandler((open: boolean) => { view.expanded = open; });
    if (context.state) context.state[PENDING_CARD] = view;
    return card;
  };
  return {
    renderShell: "self",
    renderCall(args: any, theme: any, context: any) {
      if (context.isPartial === false) return new EmptyComponent();
      if (toolName === "bash" || (isSubagent && context.argsComplete)) return pendingCard(args, context, theme);
      const padding = " ".repeat(Math.max(0, context.outputPad ?? 1));
      return new OneLineComponent((width) => padding + toolSummary(toolName, args, undefined, context, theme, false, true, width - padding.length));
    },
    renderResult(result: any, options: any, theme: any, context: any) {
      if (options.isPartial) {
        // Pi renders call then result. Refresh the single pending call card
        // with live output without adding a second transcript row.
        if (context.state?.[PENDING_CARD]) pendingCard(context.args, context, theme, result);
        return new EmptyComponent();
      }
      const previous = context.lastComponent instanceof CollapsibleToolResultComponent ? context.lastComponent : undefined;
      const detailTheme = withToolTitleColor(theme);
      const summary = (expanded: boolean, width?: number) => toolSummary(toolName, context.args, result, context, theme, expanded, false, width);
      const details = () => {
        const container = new Container();
        // Row-local cache must not collide with a downstream extension's state.
        const state = context.state ?? {};
        const cache = state[DETAILS] ??= { state: {}, call: undefined, result: undefined };
        const detailContext = { ...context, expanded: true, state: cache.state };
        const assignments = isLaunch(context.args) ? subagentAssignments(toolName, context.args, result?.details, theme) : undefined;
        if (assignments) container.addChild(assignments);
        // The native management header often prints only the action. Preserve the
        // target, view, steering message and other actual inputs in the disclosure.
        if (isSubagent && !assignments && Object.keys(context.args ?? {}).length) container.addChild(inputs(context.args, theme));
        if (toolName === "bash") {
          const command = highlightedBashCall(context.args, theme);
          if (command) container.addChild(command);
        } else {
          try {
            cache.call = typeof source.renderCall === "function" ? source.renderCall(context.args, detailTheme, { ...detailContext, lastComponent: cache.call }) : undefined;
          } catch { cache.call = undefined; }
          if (typeof cache.call?.render === "function") {
            container.addChild(diffHeadingColors(cache.call, result?.details, theme));
            container.addChild(longToolPaths(context.args, theme));
          }
          else if (!isSubagent && !assignments && context.args && Object.keys(context.args).length > 0) container.addChild(inputs(context.args, theme));
        }
        let output: any;
        if (toolName === "read") output = numberedReadResult(result, theme, detailContext, false);
        if (toolName === "lsp_diagnostics") output = new Text(theme.fg(UI_COLORS.output, diagnosticText(rawResultText(result)) || "No diagnostic report received"), 0, 0);
        const applied = result?.details?.result?.applied;
        const onlyNewFiles = toolName !== "apply_patch" || (Array.isArray(applied) && applied.length > 0 && applied.every((file: any) => file.action === "add"));
        if (["write", "apply_patch"].includes(toolName) && !context.isError && onlyNewFiles) {
          output = numberedNewFileResult(toolName, result, theme);
        }
        if (!output && !context.isError) output = wrappedToolDiff(toolName, result?.details, theme);
        if (output && ["edit", "write", "apply_patch"].includes(toolName) && rawResultText(result)) {
          const raw = rawResultText(result);
          const shownDiff = typeof result?.details?.diff === "string" ? result.details.diff : "";
          // Native edit results sometimes include the same display diff as details.
          const extra = shownDiff ? raw.replace(shownDiff, "").trim() : raw;
          if (extra) {
            const complete = new Container();
            complete.addChild(output);
            complete.addChild(new Text(theme.fg(UI_COLORS.output, diagnosticText(extra)), 0, 0));
            output = complete;
          }
        }
        if (!output && isSubagent && !isLaunch(context.args) && rawResultText(result).trim()) {
          output = toolOutput(toolName, rawResultText(result), theme, result?.details);
        }
        if (!output && typeof source.renderResult === "function") {
          try {
            cache.result = source.renderResult(result, { ...options, expanded: true }, detailTheme, { ...detailContext, lastComponent: cache.result });
            if (typeof cache.result?.render === "function") {
              const raw = rawResultText(result);
              const header = toolName === "codemode" && /^Script (?:completed|failed)\nWall time [\d.]+ seconds\nOutput:\n$/.test(result?.content?.[0]?.text ?? "");
              const text = header ? rawResultText({ content: result.content.slice(1) }) : raw;
              output = enrichToolOutput(cache.result, toolName, text, theme, result?.details);
            }
          } catch {
            container.addChild(new Text(theme.fg(UI_COLORS.warning, "Detail renderer unavailable; raw output follows."), 0, 0));
          }
        }
        if (!output) output = toolOutput(toolName, rawResultText(result) || (result?.content?.some((p: any) => p.type === "image") ? "Image output shown below" : "No text output"), theme, result?.details);
        container.addChild(diffHeadingColors(output, result?.details, theme));
        return container;
      };
      const component = previous ?? new CollapsibleToolResultComponent(summary, details, theme);
      // Before the first result Pi ignores clicks. Carry a local Bash toggle
      // across completion only until the native expansion state catches up.
      const pending = context.state?.[PENDING_CARD];
      const expanded = policy === "expanded" || options.expanded === true;
      const override = toolName === "bash" && pending?.global === expanded && pending.expanded !== expanded;
      if (override) {
        // Keep only the toggle, not the last streaming output.
        context.state[PENDING_CARD] = { global: expanded, expanded: pending.expanded };
        component.setToggleHandler(() => {
          delete context.state[PENDING_CARD];
          component.setToggleHandler(undefined);
        });
      } else if (pending) {
        delete context.state[PENDING_CARD];
        component.setToggleHandler(undefined);
      }
      component.update(summary, details, theme, override ? pending.expanded : expanded, context.outputPad ?? 1);
      return component;
    },
  };
}

const DETAILS = Symbol("visual-polish-tool-details");
const PENDING_CARD = Symbol("visual-polish-pending-card");

export function createCompactToolRenderers(name: string): any { return decorateToolResultRenderer(undefined, "collapse", name); }

interface NestedCall { name: string; args?: string; status?: string; error?: string; durationMs?: number }
const isMcpCall = (call: NestedCall) => typeof call?.name === "string" && call.name.startsWith("mcp__");

class CodemodeRows extends Container {
  parent?: any;
  cards: { card: CollapsibleToolResultComponent; expanded: boolean }[] = [];
  globalExpanded?: boolean;
}

/** Native codemode retains call previews, not nested results. Keep its script
 * and output on the parent row and give MCP methods their own disclosures. */
export function decorateCodemodeRenderer(source: any): any {
  const parent = decorateToolResultRenderer(source, "collapse", "codemode");
  return {
    ...parent,
    renderResult(result: any, options: any, theme: any, context: any) {
      const calls: NestedCall[] = Array.isArray(result?.details?.calls) ? result.details.calls : [];
      const rows = context.lastComponent instanceof CodemodeRows ? context.lastComponent : new CodemodeRows();
      const globalChanged = options.expanded !== rows.globalExpanded;
      rows.globalExpanded = options.expanded;
      rows.clear();
      const mcpCalls = calls.filter(isMcpCall);
      if (calls.length || !options.isPartial) {
        const presentation = mcpCalls.length ? { ...result, details: { ...result.details, calls: calls.filter((call) => !isMcpCall(call)) } } : result;
        rows.parent = options.isPartial ? undefined : parent.renderResult(presentation, options, theme, { ...context, lastComponent: rows.parent });
        if (rows.parent) rows.addChild(rows.parent);
      }
      rows.cards.length = mcpCalls.length;
      for (const [index, call] of mcpCalls.entries()) {
        const pending = call.status === "running";
        const failed = call.status === "error";
        const argsText = typeof call.args === "string" ? stripTerminalSequences(call.args) : "";
        let args: unknown;
        try { args = JSON.parse(argsText); } catch { /* Codemode can truncate previews. */ }
        const summary = (expanded: boolean, width?: number) => toolSummary(call.name, args,
          { content: [{ type: "text", text: failed ? call.error || "Failed" : call.status === "cancelled" ? "Cancelled" : "Completed" }] },
          { isError: failed, durationMs: call.durationMs }, theme, expanded, pending, width);
        const details = () => {
          const body = new Container();
          body.addChild(args && typeof args === "object" && Object.keys(args).length ? toolArguments(call.name, args, theme)
            : argsText ? new Text(toolCode(argsText, "json", theme).join("\n"), 0, 0)
            : new Text(theme.fg(UI_COLORS.muted, "No arguments recorded"), 0, 0));
          if (call.error) body.addChild(toolOutput(call.name, call.error, theme));
          return body;
        };
        let row = rows.cards[index];
        if (!row) {
          const card = new CollapsibleToolResultComponent(summary, details, theme);
          const state = { card, expanded: options.expanded === true };
          card.setToggleHandler((expanded) => { state.expanded = expanded; });
          row = rows.cards[index] = state;
        } else if (globalChanged) row.expanded = options.expanded === true;
        row.card.update(summary, details, theme, row.expanded, context.outputPad ?? 1);
        rows.addChild(row.card);
      }
      return rows;
    },
  };
}

export function registerToolPresentation(pi: any): void {
  pi.registerToolRenderer((name: string, next: () => any) => name === "codemode"
    ? decorateCodemodeRenderer(next()) : decorateToolResultRenderer(next(), "collapse", name));
}

