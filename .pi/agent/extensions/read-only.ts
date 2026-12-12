import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { confirmIfBusy } from "../lib/command-palette/busy.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import { SESSION_ENTRIES, latestCustomEntry } from "../lib/contracts/session-entries.ts";

const inspectionTools = new Set([
  "read", "ls", "grep", "find", "question", "todo",
  "lsp_diagnostics", "lsp_hover", "lsp_definition", "lsp_references", "lsp_symbols",
  "session_search", "session_list", "session_read", "tool_search",
  "web_search", "web_enable", "source_check", "fetch_content", "get_search_content",
  "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource",
]);

// Intentionally not a general shell parser. Admit simple literal pipelines
// and only commands whose switches cannot start programs or write files.
const inspectionCommands: Record<string, RegExp> = {
  ls: /^-[aAbCFGghilnoOpqrstTu1]+$/,
  cat: /^-[benstuv]+$/,
  pwd: /^-[LP]$/,
  head: /^-(?:[nc]|\d+)$/,
  tail: /^-(?:[nc]|\d+)$/,
  wc: /^-[clmw]+$/,
  grep: /^-[EFGHILRacdefhilnorsvwxyABCU]+$/,
  stat: /^-[Llnqrsx]+$/,
};

export function isReadOnlyShellCommand(input: unknown): boolean {
  if (typeof input !== "string" || !input.trim() || /[\x00-\x08\x0a-\x1f\x7f`$\\<>&;*?~\[\]{}#!]/.test(input)) return false;
  return input.trim().split("|").every((segment) => {
    const literal = /(?:"[^"]*"|'[^']*'|[^\s"'()]+)(?:[ \t]+|$)/gy;
    const text = segment.trim();
    const tokens: string[] = [];
    let end = 0;
    for (const match of text.matchAll(literal)) {
      tokens.push(match[0].trimEnd());
      end += match[0].length;
    }
    const [command, ...args] = tokens;
    if (end !== text.length || !command || !Object.hasOwn(inspectionCommands, command)) return false;
    return args.every((token) => {
      const arg = token.replace(/^(?:"(.*)"|'(.*)')$/, "$1$2");
      return !arg.startsWith("-") || arg === "-" || arg === "--" || inspectionCommands[command]!.test(arg);
    });
  });
}

export default function readOnly(pi: ExtensionAPI): void {
  let enabled = false;
  const publish = (ctx: ExtensionContext) => {
    ctx.ui.setStatus("read-only", enabled ? ctx.ui.theme.fg("mdLink", "󰷪 ") : undefined);
    pi.events.emit(EVENTS.readOnly, { enabled });
  };

  pi.on("session_start", (_event, ctx) => {
    // Use session-wide history so navigating a branch can't silently lift the gate.
    enabled = latestCustomEntry<{ enabled: boolean }>(ctx.sessionManager.getEntries(), SESSION_ENTRIES.readOnly)?.enabled === true;
    publish(ctx);
  });
  pi.events.on(EVENTS.readOnlyToggle, async (data) => {
    const ctx = (data as { ctx?: ExtensionContext } | undefined)?.ctx;
    if (!ctx) return;
    const next = !enabled;
    if (!next && !await confirmIfBusy(ctx, "Turn off read-only mode", "The current response may make changes on its next tool call.")) return;
    if (enabled === next) return;
    pi.appendEntry(SESSION_ENTRIES.readOnly, { enabled: next });
    enabled = next;
    publish(ctx);
    ctx.ui.notify(`Read-only mode ${enabled ? "on" : "off"}`, "info");
  });

  pi.on("before_agent_start", (event) => {
    if (enabled) event.systemPromptOptions.sections.local_read_only =
      "Read-only mode is on. Inspect and research only. Do not edit files, run code that can modify them, delegate work, or call mutating tools. Prefer read, ls, grep, and find over shell commands.";
  });
  pi.on("context", ({ messages }) => {
    // Old sessions may contain a hidden plan-mode prompt; do not replay it.
    const kept = messages.filter((message) => !(message.role === "custom" && message.customType === "simple-plan-mode-context"));
    if (kept.length !== messages.length) return { messages: kept };
  });
  pi.on("tool_call", (event) => {
    if (!enabled) return;
    const name = event.toolName;
    if (inspectionTools.has(name) || (name === "bash" && isReadOnlyShellCommand(event.input.command))) return;
    if (name === "codemode" || name.startsWith("mcp__")) {
      const tool = pi.getAllTools().find((candidate) => candidate.name === name);
      // Native codemode is sandboxed; nested calls go through this same gate.
      if (name === "codemode" ? tool?.sourceInfo.path === "builtin:codemode" :
        tool?.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true) return;
    }
    return { block: true, reason: `Read-only mode blocked ${name}. Use an inspection tool or turn read-only mode off in the palette.` };
  });
}
