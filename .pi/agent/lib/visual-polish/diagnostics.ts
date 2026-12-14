import { disclosure } from "./disclosure.ts";
import { SUCCESS_CHECK, UI_COLORS } from "./colors.ts";
import { stripTerminalSequences, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { compactPath } from "./code-rendering.ts";
import { CollapsibleToolResultComponent } from "./collapsible.ts";

export function diagnosticText(text: string): string {
  // Presentation only. Preserve the original provider/tool payload verbatim.
  return stripTerminalSequences(text).replace(/(?:⚠|✅|ℹ|❌)\uFE0F?\s*/gu, "").trim();
}

export function diagnosticSummary(text: string): {
  servers: string[]; errors: number; warnings: number; hints: number; partial: boolean; provenance: string;
  outcome?: "clean" | "unavailable" | "no report" | "skipped" | "cancelled";
} {
  const clean = diagnosticText(text);
  // pi-lsp emits text only. Match its report lines, not words embedded in
  // diagnostic messages (e.g. "symbol unavailable" or "no diagnostics").
  const reports = [...clean.matchAll(/^([A-Za-z][\w.-]*):[ \t]*([^\r\n]*)/gm)]
    .filter((m) => !["LSP", "Snapshot", "Related", "Note", "Error", "Warning"].includes(m[1]));
  const servers = [...new Set(reports.map((m) => m[1]))];
  const issues = [...clean.matchAll(/^.+:\d+:\d+\s+-\s+(error|warning|hint|info|diagnostic):/gm)].map((m) => m[1]);
  const emptyReport = /^no diagnostics(?: reported in the current snapshot)?\.?$/i;
  const emptyServers = new Set(reports.filter((m) => emptyReport.test(m[2])).map((m) => m[1]));
  const partial = /^…\s+(?:\d+ more diagnostics|output truncated)/im.test(clean);
  const notes = reports.map((m) => m[2]).join("\n");
  const provenance = /^stale\b/im.test(notes) ? "stale"
    : /^cached snapshot\b/im.test(notes) ? "cached snapshot"
    : /^unversioned\b/im.test(notes) ? "unversioned snapshot"
    : /^pull snapshot\b/im.test(notes) ? "pull snapshot"
    : /^server snapshot\b/im.test(notes) ? "server snapshot" : "snapshot";
  const unavailable = /^(?:LSP diagnostics unavailable: )?no matching (?:enabled\/trusted |LSP )?server\b/im.test(clean);
  const noReport = /^(?:no diagnostic report received|(?:diagnostics unavailable: )?no server snapshot|diagnostics unavailable: expected a full pull report)\b/im.test(notes);
  const skipped = /^skipped\b/im.test(notes);
  const allEmpty = servers.length > 0 && emptyServers.size === servers.length;
  // The LSP version field is optional (TypeScript, for example, omits it).
  // Accept explicit reports received for this check, but not a possible
  // didClose clear or a cached report from an earlier check.
  const current = !["stale", "cached snapshot"].includes(provenance)
    && !/^unversioned snapshot after close\/open\b/im.test(notes);
  const outcome = unavailable ? "unavailable" : /^cancelled\.?$/i.test(clean) ? "cancelled"
    : noReport ? "no report" : skipped ? "skipped"
    : !issues.length && !partial && allEmpty && current ? "clean"
    : !issues.length && !allEmpty && !partial ? "no report" : undefined;
  return {
    servers, errors: issues.filter((s) => s === "error").length, warnings: issues.filter((s) => s === "warning").length,
    hints: issues.filter((s) => s === "hint" || s === "info").length, partial, provenance, outcome,
  };
}

export function diagnosticHeading(text: string, theme: any, expanded: boolean, path?: string, failed = false): string {
  const summary = diagnosticSummary(text);
  const name = summary.servers.join(", ") || "LSP";
  const provenance = summary.provenance;
  const outcome = failed ? "failed" : summary.outcome;
  const parts: string[] = [];
  const count = (n: number, singular: string, token: string) => {
    if (n > 0) parts.push(theme.fg(token, `${summary.partial ? "≥" : ""}${n} ${singular}${n === 1 ? "" : "s"}`));
  };
  count(summary.errors, "error", UI_COLORS.error);
  count(summary.warnings, "warning", UI_COLORS.warning);
  if (summary.hints) parts.push(theme.fg(UI_COLORS.muted, `${summary.hints} hints/info`));
  if (outcome === "clean") parts.push(theme.fg(UI_COLORS.success, SUCCESS_CHECK));
  else if (outcome) parts.push(theme.fg(failed ? UI_COLORS.error : outcome === "unavailable" ? UI_COLORS.warning : UI_COLORS.muted, outcome));
  if (provenance !== "snapshot") parts.push(theme.fg(provenance === "stale" ? UI_COLORS.warning : UI_COLORS.muted, provenance));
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
    const details = () => new Text(theme.fg(UI_COLORS.output, diagnosticText(text) || "No diagnostic report received"), 0, 0);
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
