import { disclosure } from "./disclosure.ts";
import { UI_COLORS } from "./colors.ts";
import { stripTerminalSequences, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { compactPath } from "./code-rendering.ts";
import { CollapsibleToolResultComponent } from "./collapsible.ts";

export function diagnosticText(text: string): string {
  // Presentation only. Preserve the original provider/tool payload verbatim.
  return stripTerminalSequences(text).replace(/(?:⚠|✅|ℹ|❌)\uFE0F?\s*/gu, "").trim();
}

export function diagnosticSummary(text: string): {
  servers: string[]; errors: number; warnings: number; hints: number; known: boolean; partial: boolean; provenance: string;
} {
  const clean = diagnosticText(text);
  const servers = [...new Set([...clean.matchAll(/^([A-Za-z][\w.-]*):(?:\s|$)/gm)].map((m) => m[1]).filter((name) => !["LSP", "Snapshot", "Related", "Note", "Error", "Warning"].includes(name)))];
  const issues = [...clean.matchAll(/^.+:\d+:\d+\s+-\s+(error|warning|hint|info):/gm)].map((m) => m[1]);
  const unavailable = /unavailable|no matching.*server|did not publish|no server snapshot/i.test(clean);
  const known = issues.length > 0 || (servers.length > 0 && /no diagnostics(?:\s|$|[.,])/i.test(clean));
  const partial = /(?:more diagnostics|output truncated)/i.test(clean);
  const provenance = unavailable ? "unavailable" : /\bstale\b/i.test(clean) ? "stale"
    : /\bcached\b/i.test(clean) ? "cached snapshot" : /\bunversioned\b/i.test(clean) ? "unversioned snapshot"
    : /pull snapshot/i.test(clean) ? "pull snapshot" : /server snapshot|document version/i.test(clean) ? "server snapshot" : "snapshot";
  return {
    servers, errors: issues.filter((s) => s === "error").length, warnings: issues.filter((s) => s === "warning").length,
    hints: issues.filter((s) => s === "hint" || s === "info").length, known, partial, provenance,
  };
}

export function diagnosticHeading(text: string, theme: any, expanded: boolean, path?: string, failed = false): string {
  const summary = diagnosticSummary(text);
  const name = summary.servers.join(", ") || "LSP";
  const provenance = failed ? "failed · unavailable" : summary.provenance;
  const parts: string[] = [];
  const count = (n: number, singular: string, token: string) => {
    if (n > 0) parts.push(theme.fg(token, `${summary.partial ? "≥" : ""}${n} ${singular}${n === 1 ? "" : "s"}`));
  };
  count(summary.errors, "error", UI_COLORS.error);
  count(summary.warnings, "warning", UI_COLORS.warning);
  if (summary.hints) parts.push(theme.fg(UI_COLORS.muted, `${summary.hints} hints/info`));
  if (provenance !== "snapshot") parts.push(theme.fg(failed ? UI_COLORS.error : provenance === "unavailable" || provenance === "stale" ? UI_COLORS.warning : UI_COLORS.muted, provenance));
  if (summary.partial) parts.push(theme.fg(UI_COLORS.muted, "partial list"));
  if (path) parts.push(theme.fg(UI_COLORS.subtle, truncateToWidth(compactPath(path), 36, "…")));
  return `${theme.fg(UI_COLORS.secondary, disclosure(expanded))} ${theme.fg(UI_COLORS.muted, "")} ${theme.fg(UI_COLORS.secondary, theme.bold(name))}`
    + (parts.length ? " · " + parts.join(" · ") : "");
}

/** Custom messages lack Pi's tool MouseRegion, so their header owns its toggle. */
export function createDiagnosticNoticeRenderer() {
  const states = new WeakMap<object, { expanded: boolean; nativeExpanded: boolean; component: CollapsibleToolResultComponent }>();
  return (message: any, options: any, theme: any): CollapsibleToolResultComponent => {
    const text = typeof message?.details?.summary === "string" ? message.details.summary
      : typeof message?.content === "string" ? message.content : "";
    const path = typeof message?.details?.path === "string" ? message.details.path : undefined;
    const heading = (expanded: boolean) => diagnosticHeading(text, theme, expanded, path);
    const details = () => new Text(theme.fg(UI_COLORS.output, diagnosticText(text) || "Diagnostic snapshot unavailable"), 0, 0);
    let state = states.get(message);
    if (!state) {
      state = { expanded: options.expanded === true, nativeExpanded: options.expanded === true, component: new CollapsibleToolResultComponent(heading, details, theme) };
      states.set(message, state);
    }
    if (state.nativeExpanded !== (options.expanded === true)) {
      state.expanded = options.expanded === true;
      state.nativeExpanded = options.expanded === true;
    }
    const current = state;
    current.component.update(heading, details, theme, current.expanded, options.outputPad ?? 1);
    current.component.setToggleHandler((expanded) => { current.expanded = expanded; });
    return current.component;
  };
}

export const renderLspDiagnosticNotice = createDiagnosticNoticeRenderer();
