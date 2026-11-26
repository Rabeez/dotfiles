interface ToolInfo {
  name: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
  };
}

interface PlanModeState {
  enabled: boolean;
  toolsBeforePlan?: string[];
}

const SAFE_TOOL_NAMES = new Set([
  "read",
  "bash",
  "grep",
  "find",
  "ls",
  "question",
  "todo",
  "lsp_diagnostics",
  "lsp_hover",
  "lsp_definition",
  "lsp_references",
  "lsp_symbols",
  "session_search",
  "session_list",
  "session_read",
]);

const SAFE_SIMPLE_COMMANDS = new Set([
  "bat",
  "cal",
  "cat",
  "date",
  "df",
  "diff",
  "du",
  "eza",
  "fd",
  "file",
  "find",
  "grep",
  "head",
  "id",
  "jq",
  "less",
  "ls",
  "more",
  "printenv",
  "ps",
  "pwd",
  "rg",
  "sort",
  "stat",
  "tail",
  "tree",
  "type",
  "uname",
  "uniq",
  "uptime",
  "wc",
  "which",
  "whoami",
]);

function commandWords(command: string): string[] {
  return command.trim().split(/\s+/).filter(Boolean);
}

function isSafeGit(words: string[]): boolean {
  const subcommand = words[1];
  if (!subcommand) return false;
  if (["status", "log", "diff", "show", "rev-parse", "ls-files", "ls-tree", "cat-file"].includes(subcommand)) return true;
  if (subcommand === "branch") return !words.slice(2).some((word) => /^-[dDmM]$/.test(word) || word === "--delete" || word === "--move");
  if (subcommand === "remote") return words.length === 2 || words[2] === "-v" || words[2] === "get-url";
  if (subcommand === "config") return words[2] === "--get" || words[2] === "--get-all" || words[2] === "--list";
  return false;
}

function isSafePackageQuery(words: string[]): boolean {
  const manager = words[0];
  const subcommand = words[1];
  if (!subcommand) return false;
  if (manager === "npm") return ["list", "ls", "view", "info", "search", "outdated"].includes(subcommand);
  if (manager === "pnpm") return ["list", "ls", "view", "info", "why", "outdated"].includes(subcommand);
  if (manager === "yarn") return ["list", "info", "why"].includes(subcommand);
  return false;
}

function isSafePipelineCommand(command: string): boolean {
  const words = commandWords(command);
  if (words.length === 0) return false;
  const executable = words[0].replace(/^.*\//, "");
  if (SAFE_SIMPLE_COMMANDS.has(executable)) {
    if (executable === "find" && words.some((word) => ["-delete", "-exec", "-execdir", "-ok", "-okdir"].includes(word))) return false;
    if (executable === "fd" && words.some((word) => ["-x", "-X", "--exec", "--exec-batch"].includes(word))) return false;
    if (executable === "sort" && words.some((word) => word === "-o" || word.startsWith("--output"))) return false;
    return true;
  }
  if (executable === "git") return isSafeGit(words);
  if (["npm", "pnpm", "yarn"].includes(executable)) return isSafePackageQuery([executable, ...words.slice(1)]);
  if (["node", "python", "python3", "ruby", "go", "rustc"].includes(executable)) {
    return words.length === 2 && ["--version", "-V", "version"].includes(words[1]);
  }
  return false;
}

export function isReadOnlyShellCommand(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed || /[\n\r;]/.test(trimmed) || /&&|\|\||>>?|<|\$\(|`/.test(trimmed)) return false;
  return trimmed.split("|").every(isSafePipelineCommand);
}

export function isReadOnlyTool(tool: ToolInfo | undefined): boolean {
  if (!tool) return false;
  if (SAFE_TOOL_NAMES.has(tool.name)) return true;
  return tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true;
}

export function planModeToolNames(activeTools: string[], allTools: ToolInfo[]): string[] {
  const byName = new Map(allTools.map((tool) => [tool.name, tool]));
  const candidates = new Set([...activeTools, ...SAFE_TOOL_NAMES]);
  return [...candidates].filter((name) => isReadOnlyTool(byName.get(name)));
}

export default function planMode(pi: any): void {
  let enabled = false;
  let toolsBeforePlan: string[] | undefined;

  pi.registerFlag("plan", {
    description: "Start in read-only plan mode",
    type: "boolean",
    default: false,
  });

  function publishMode(ctx: any): void {
    pi.events.emit(EVENTS.planMode, { enabled, ctx });
  }

  function persist(): void {
    pi.appendEntry(SESSION_ENTRIES.planMode, { enabled, toolsBeforePlan } satisfies PlanModeState);
  }

  function notifyMode(ctx: any, message: string, colorToken: "accent" | "border"): void {
    const rendered = ctx?.ui?.theme?.fg?.(colorToken, message) ?? message;
    ctx?.ui?.notify?.(rendered, "info");
  }

  function enable(ctx: any, notify = true): void {
    if (enabled) {
      publishMode(ctx);
      return;
    }
    const activeTools: string[] = pi.getActiveTools();
    toolsBeforePlan = activeTools;
    enabled = true;
    pi.setActiveTools(planModeToolNames(activeTools, pi.getAllTools()));
    publishMode(ctx);
    persist();
    if (notify) notifyMode(ctx, "Plan mode enabled: read-only tools only", "accent");
  }

  function disable(ctx: any, notify = true): void {
    if (!enabled) {
      publishMode(ctx);
      return;
    }
    enabled = false;
    if (toolsBeforePlan) pi.setActiveTools(toolsBeforePlan);
    toolsBeforePlan = undefined;
    publishMode(ctx);
    persist();
    if (notify) notifyMode(ctx, "Build mode enabled: full tool access restored", "border");
  }

  function toggle(ctx: any): void {
    if (enabled) disable(ctx);
    else enable(ctx);
  }

  pi.registerCommand("plan", {
    description: "Toggle read-only plan mode: /plan [on|off|status]",
    handler: async (args: string, ctx: any) => {
      const action = args.trim().toLowerCase();
      if (action === "on") enable(ctx);
      else if (action === "off") disable(ctx);
      else if (action === "status") ctx.ui.notify(`Plan mode: ${enabled ? "on" : "off"}`, "info");
      else toggle(ctx);
    },
  });

  pi.registerShortcut("ctrl+shift+p", {
    description: "Toggle read-only plan mode",
    handler: async (ctx: any) => toggle(ctx),
  });

  pi.events.on(EVENTS.planToggle, (event: any) => toggle(event?.ctx));

  pi.on("tool_call", async (event: any) => {
    if (!enabled) return;
    if (event.toolName === "bash") {
      const command = typeof event.input?.command === "string" ? event.input.command : "";
      if (isReadOnlyShellCommand(command)) return;
      return { block: true, reason: `Plan mode blocked a non-read-only command: ${command || "(missing command)"}` };
    }
    const tool = pi.getAllTools().find((candidate: ToolInfo) => candidate.name === event.toolName);
    if (!isReadOnlyTool(tool)) {
      return { block: true, reason: `Plan mode blocked non-read-only tool: ${event.toolName}` };
    }
  });

  pi.on("before_agent_start", async () => {
    if (!enabled) return;
    return {
      message: {
        customType: SESSION_ENTRIES.planModeContext,
        display: false,
        content: `[PLAN MODE ACTIVE]
This is a read-only exploration and planning turn.
- Inspect and analyze the codebase without modifying files or external systems.
- Ask focused questions when a requirement or preference is missing.
- Return findings, recommendations, or a concrete implementation plan as appropriate.
- Do not claim that changes were made or attempt to execute the plan.`,
      },
    };
  });

  pi.on("context", async (event: any) => {
    if (enabled) return;
    return {
      messages: event.messages.filter((message: any) => message?.customType !== SESSION_ENTRIES.planModeContext),
    };
  });

  pi.on("agent_before_settle", (event: any, ctx: any) => {
    if (enabled && event?.outcome === "completed") pi.events.emit(EVENTS.planReady, { ctx });
  });

  pi.on("session_start", async (_event: any, ctx: any) => {
    const entries = ctx.sessionManager.getBranch?.() ?? ctx.sessionManager.getEntries();
    const state = latestCustomEntry<PlanModeState>(entries, SESSION_ENTRIES.planMode);
    const startEnabled = pi.getFlag("plan") === true || state?.enabled === true;
    enabled = false;
    toolsBeforePlan = state?.toolsBeforePlan;
    if (startEnabled) {
      const activeTools: string[] = toolsBeforePlan ?? pi.getActiveTools();
      toolsBeforePlan = activeTools;
      enabled = true;
      pi.setActiveTools(planModeToolNames(activeTools, pi.getAllTools()));
      persist();
    }
    publishMode(ctx);
  });
}
import { EVENTS } from "../lib/contracts/events.ts";
import { SESSION_ENTRIES, latestCustomEntry } from "../lib/contracts/session-entries.ts";
