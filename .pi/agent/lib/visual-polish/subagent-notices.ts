import { getMarkdownTheme, type EntryRenderer, type ExtensionAPI, type MessageRenderer } from "@earendil-works/pi-coding-agent";
import { Markdown, Text, stripTerminalSequences } from "@earendil-works/pi-tui";
import { CollapsibleToolResultComponent } from "./collapsible.ts";
import { UI_COLORS } from "./colors.ts";
import { disclosure } from "./disclosure.ts";
import { toolIcon } from "./tool-summary.ts";

const CONTROL = "subagent_control_notice";
const WATCHDOG = "subagent_watchdog_warning";
const REPLY = "subagent_supervisor_reply";
// Interactive slash inspectors are not tool calls or notices; keep their live controls.
const notices = new Map([
  [CONTROL, "Control notice"],
  ["subagent_steering_notice", "Steering update"],
  ["subagent_supervisor_request", "Supervisor request"],
  ["subagent-supervisor-unanswered", "Unanswered supervisor requests"],
  ["subagent-supervisor-blocked", "Blocked supervisor requests"],
  ["subagent-notify", "Background run finished"],
  ["subagent-completion-unanswered", "Unanswered completion results"],
  ["subagent-completion-unhandled", "Unhandled completion results"],
  ["subagent-wait-subscription", "Run status update"],
  ["subagent-incremental-child-notify", "Workflow child update"],
  ["subagent-workflow-result-write-failed", "Workflow result save failed"],
  ["subagent-auto-resume", "Workflow auto-resume failed"],
  ["subagent-slash-text-result", "Subagent report"],
  ["subagents-admin", "Agent configuration"],
  [WATCHDOG, "Watchdog warning"],
  ["subagent_watchdog_clarification", "Watchdog needs clarification"],
  [REPLY, "Supervisor reply"],
]);

function clean(value: string): string {
  return stripTerminalSequences(value).replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}

function singleLine(value: string): string {
  return value.replace(/\*\*([^*]+)\*\*|`([^`]+)`/g, "$1$2").replace(/\s+/g, " ").trim();
}

function records(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const attentionTitle = /^Subagent needs attention:\s*(.+)$/i;

function fields(data: Record<string, unknown>, labels: Record<string, string>): string {
  return Object.entries(labels).flatMap(([key, label]) => {
    const value = data[key];
    return typeof value === "string" && value.trim() ? [`${label}: ${clean(value).trim()}`]
      : typeof value === "number" || typeof value === "boolean" ? [`${label}: ${value}`] : [];
  }).join("\n");
}

function createNoticeCardRenderer() {
  const states = new WeakMap<object, { expanded: boolean; global: boolean; card: CollapsibleToolResultComponent }>();
  return (message: Parameters<MessageRenderer>[0], options: { expanded: boolean; outputPad?: number },
    theme: Parameters<MessageRenderer>[2], identity: object = message) => {
    const fallback = notices.get(message.customType);
    if (!fallback) return undefined;
    const body = clean(typeof message.content === "string" ? message.content
      : message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n")).trim();
    const firstLine = singleLine(body.split("\n", 1)[0] ?? "");
    const data = records(message.details);
    const watchdog = message.customType === WATCHDOG;
    const reply = message.customType === REPLY;
    const structured = watchdog ? fields(data, {
      summary: "Concern", evidence: "Evidence", recommendedAction: "Recommended action", agent: "Agent", runId: "Run",
      importance: "Importance", category: "Category", source: "Source", state: "State", stale: "Stale", stalemateRepeats: "Repeats",
    }) : reply ? fields(data, { agent: "Agent", requestId: "Request", runId: "Run", childIndex: "Child index", childTarget: "Child target", message: "Reply" }) : "";
    const event = records(data.event);
    const attention = message.customType === CONTROL && (event.type === "needs_attention" || attentionTitle.test(firstLine));
    const agent = typeof event.agent === "string" ? singleLine(clean(event.agent)) : attentionTitle.exec(firstLine)?.[1];
    const target = typeof data.agent === "string" ? singleLine(clean(data.agent)) : "";
    const title = watchdog ? `Watchdog ${data.severity === "blocker" ? "blocker" : data.severity === "concern" ? "concern" : "warning"}${target ? ` · ${target}` : ""}`
      : reply ? `Reply${target ? ` to ${target}` : ""}`
      : attention ? `${agent || "Child"} needs attention` : firstLine || fallback;
    const signal = watchdog && typeof data.summary === "string" ? clean(data.summary) : attention ? /^Signal:\s*(.+)$/m.exec(body)?.[1] : undefined;
    const severity = watchdog ? data.severity === "blocker" ? UI_COLORS.error : UI_COLORS.warning
      : attention ? UI_COLORS.warning
      : /\b(?:failed|blocked|unhandled)\b/i.test(title) ? UI_COLORS.error
      : /\b(?:paused|stopped|unanswered|needs a decision)\b/i.test(title) ? UI_COLORS.warning
      : /\bcompleted\b/i.test(title) ? UI_COLORS.success : UI_COLORS.muted;
    const heading = (expanded: boolean) =>
      `${theme.fg(UI_COLORS.secondary, disclosure(expanded))} ${theme.fg(UI_COLORS.muted, toolIcon("subagent"))} `
      + `${theme.fg(UI_COLORS.secondary, theme.bold("Subagent"))} ${theme.fg(UI_COLORS.muted, "·")} ${theme.fg(severity, title)}`
      + (!expanded && signal ? theme.fg(UI_COLORS.muted, ` · ${singleLine(signal)}`) : "");
    // Preserve code and identifiers verbatim in structured fields and control notices.
    const details = () => message.customType === CONTROL || watchdog || reply
      ? new Text((structured || body || fallback).split("\n").slice(attention && attentionTitle.test(firstLine) ? 1 : 0).map((line) => {
        const field = /^([\w ]+): (.*)$/.exec(line);
        return field ? theme.fg(UI_COLORS.heading, theme.bold(`${field[1]}:`)) + theme.fg(UI_COLORS.output, ` ${field[2]}`)
          : theme.fg(UI_COLORS.output, line);
      }).join("\n"), 0, 0)
      : new Markdown(body, 0, 0, getMarkdownTheme(), { color: (text) => theme.fg(UI_COLORS.output, text) });

    let state = states.get(identity);
    if (!state) {
      state = { expanded: options.expanded, global: options.expanded, card: new CollapsibleToolResultComponent(heading, details, theme) };
      const current = state;
      state.card.setToggleHandler((expanded) => { current.expanded = expanded; });
      states.set(identity, state);
    } else if (state.global !== options.expanded) {
      state.global = state.expanded = options.expanded;
    }
    state.card.update(heading, details, theme, state.expanded, options.outputPad ?? 1);
    return state.card;
  };
}

export function createSubagentNoticeRenderer(): MessageRenderer { return createNoticeCardRenderer(); }

export function createSubagentEntryRenderer(): EntryRenderer {
  const render = createNoticeCardRenderer();
  return (entry, options, theme) => render({ role: "custom", customType: entry.customType, content: "",
    timestamp: 0, display: true, details: entry.data }, options, theme, entry);
}

export function registerSubagentNotices(pi: Pick<ExtensionAPI, "registerMessageRenderer"> & Partial<Pick<ExtensionAPI, "registerEntryRenderer">>): void {
  // Pi uses the first registered renderer in extension load order. Local
  // extensions load ahead of npm packages in this setup.
  const render = createSubagentNoticeRenderer();
  for (const type of notices.keys()) if (type !== REPLY) pi.registerMessageRenderer(type, render);
  const entry = createSubagentEntryRenderer();
  for (const type of [WATCHDOG, REPLY]) pi.registerEntryRenderer?.(type, entry);
}
