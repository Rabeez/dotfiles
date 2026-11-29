import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  HStack,
  ScrollView,
  Spacer,
  visibleWidth as tuiVisibleWidth,
  VStack,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { EVENTS, type SidebarMode } from "../lib/contracts/events.ts";
import { SESSION_ENTRIES } from "../lib/contracts/session-entries.ts";
import {
  changedModifiedPaths,
  collectModifiedFiles,
  pathsFromToolCall,
  refreshModifiedFiles,
  touchedPathsFromBranch,
  type ModifiedFile,
} from "../lib/sidebar/modified-files.ts";
import { parseTodos, todosFromBranch, type TodoItem } from "../lib/todo/state.ts";

export { renderTodoList } from "../lib/todo/rendering.ts";

const SIDEBAR_WIDTH = 41;
const MIN_TERMINAL_WIDTH = 121;
const MAX_FILES = 8;
const SESSION_FILES_ENTRY = SESSION_ENTRIES.sidebarFiles;
const MUTATING_TOOLS = new Set(["bash", "write", "edit", "apply_patch", "subagent"]);

type VisibilityMode = SidebarMode;

interface SidebarState {
  title: string;
  cwd: string;
  contextTokens: number;
  contextPercent: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cost: number;
  turns: number;
  startedAt: number;
  lastTokensPerSecond: number | null;
  todos: TodoItem[];
  modifiedFiles: ModifiedFile[];
  mcpServers: Array<{ name: string; connected: boolean }>;
  lspServers: string[];
}

interface LspDefinition {
  id: string;
  bin: string;
  enabled?: boolean;
}

let piTheme: any = null;

function visibleWidth(text: string): number {
  return tuiVisibleWidth(text);
}

export function wrapSidebarTitle(title: string, width = SIDEBAR_WIDTH): string[] {
  return wrapTextWithAnsi(title.trim() || "New session", Math.max(1, width - 2));
}

export function wrapSidebarItem(content: string, prefix = "", width = SIDEBAR_WIDTH): string[] {
  const prefixWidth = visibleWidth(prefix);
  const continuation = " ".repeat(prefixWidth);
  const wrapped = wrapTextWithAnsi(content.trim(), Math.max(1, width - prefixWidth));
  return wrapped.map((line, index) => `${index === 0 ? prefix : continuation}${line}`);
}

export const wrapTodoItem = wrapSidebarItem;

function color(name: string, text: string): string {
  try {
    return piTheme?.fg?.(name, text) ?? text;
  } catch {
    return text;
  }
}

function bold(text: string): string {
  try {
    return piTheme?.bold?.(text) ?? `\x1b[1m${text}\x1b[22m`;
  } catch {
    return text;
  }
}

function dim(text: string): string {
  return color("dim", text);
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(Math.round(value));
}

function formatDuration(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

function section(title: string): string[] {
  return [bold(color("accent", title))];
}

export function contextPressureToken(percent: number | null): "text" | "warning" | "error" {
  if (percent !== null && percent >= 90) return "error";
  if (percent !== null && percent >= 75) return "warning";
  return "text";
}


export function shouldShowSidebar(columns: number, mode: VisibilityMode): boolean {
  if (mode === "hide") return false;
  if (mode === "show") return true;
  return columns >= MIN_TERMINAL_WIDTH;
}

function useNativeLayoutMouseRouting(component: any): void {
  // These layout classes come from pi-diff's SDK copy, so Pi cannot identify
  // their inherited Container handler by prototype identity. Layout hit-testing
  // already dispatches to the deepest child with the correct coordinates.
  Object.defineProperty(component, "handleMouse", { value: undefined, configurable: true });
}

export class ResponsiveSidebarCompositor {
  private tui: any;
  private terminal: any;
  private renderSidebar: (width: number) => string[];
  private renderFooter: (width: number) => string[];
  private isVisible: (columns: number) => boolean;
  private onContentClick?: (row: number) => boolean;
  private originalRoot: any;
  private installedRoot: any;
  private scrollView: ScrollView | null = null;
  private disposed = false;

  constructor(
    tui: any,
    renderSidebar: (width: number) => string[],
    renderFooter: (width: number) => string[],
    isVisible: (columns: number) => boolean,
    onContentClick?: (row: number) => boolean,
  ) {
    this.tui = tui;
    this.terminal = tui.terminal;
    this.renderSidebar = renderSidebar;
    this.renderFooter = renderFooter;
    this.isVisible = isVisible;
    this.onContentClick = onContentClick;
  }

  install(): void {
    if (this.tui.mode !== "fullscreen" || typeof this.tui.setLayoutRoot !== "function") return;
    this.originalRoot = this.tui.layoutRoot;
    if (!this.originalRoot) return;

    const content = {
      render: (width: number) => this.renderSidebar(width),
      handleMouse: (event: any) => {
        if (event.type !== "click" || event.button !== "left" || !this.onContentClick?.(event.y)) return undefined;
        return { handled: true, render: true };
      },
      invalidate() {},
    };
    const footer = {
      render: (width: number) => this.renderFooter(width),
      invalidate() {},
    };
    const separator = {
      render: () => Array.from({ length: Math.max(1, this.terminal.rows ?? 24) }, () => dim("│")),
      invalidate() {},
    };
    this.scrollView = new ScrollView(content, {
      follow: "none",
      primary: false,
      overscroll: "contain",
      scrollbar: "auto",
      scrollbarTrackStyle: (text) => dim(text),
      scrollbarThumbStyle: (text) => color("accent", text),
    });
    useNativeLayoutMouseRouting(this.scrollView);
    const sidebar = new VStack([
      { component: new Spacer(1), basis: 1, shrink: 0 },
      { component: this.scrollView, basis: 0, grow: 1, minSize: 1 },
      { component: footer, basis: "auto", shrink: 0 },
      { component: new Spacer(1), basis: 1, shrink: 0 },
    ]);
    useNativeLayoutMouseRouting(sidebar);
    const visible = (viewport: { width: number }) => this.isVisible(viewport.width);
    this.installedRoot = new HStack([
      { component: new Spacer(1), basis: 1, shrink: 0 },
      { component: this.originalRoot, basis: 0, grow: 1, minSize: 1 },
      { component: separator, basis: 1, shrink: 0, visible },
      { component: sidebar, basis: SIDEBAR_WIDTH, shrink: 0, visible },
      { component: new Spacer(1), basis: 1, shrink: 0 },
    ]);
    useNativeLayoutMouseRouting(this.installedRoot);
    this.tui.setLayoutRoot(this.installedRoot);
  }

  getRawColumns(): number {
    const columns = Number(this.terminal.columns);
    return Number.isFinite(columns) ? Math.max(1, Math.floor(columns)) : 80;
  }

  paint(): void {
    if (!this.disposed) this.tui.requestRender?.();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.installedRoot && this.tui.layoutRoot === this.installedRoot) this.tui.setLayoutRoot(this.originalRoot);
    this.scrollView = null;
  }
}

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function configuredMcpNames(): string[] {
  const config = readJson(join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent"), "mcp.json"));
  return Object.keys(config?.mcpServers ?? {}).sort();
}

function mcpStatus(pi: any): Array<{ name: string; connected: boolean }> {
  const tools = Array.isArray(pi.getAllTools?.()) ? pi.getAllTools() : [];
  return configuredMcpNames().map((name) => {
    const prefix = `mcp__${name.replace(/[^A-Za-z0-9_]/g, "_")}__`;
    return { name, connected: tools.some((tool: any) => tool?.name?.startsWith(prefix)) };
  });
}

function configuredLsps(cwd: string): LspDefinition[] {
  const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent");
  const globalServers = readJson(join(agentDir, "lsp.json"))?.servers ?? [];
  const projectServers = readJson(join(cwd, ".pi/lsp.json"))?.servers ?? [];
  const merged = new Map<string, LspDefinition>();
  for (const server of [...globalServers, ...projectServers]) {
    if (typeof server?.id === "string" && typeof server?.bin === "string") merged.set(server.id, server);
  }
  return [...merged.values()].filter((server) => server.enabled !== false);
}

function pollConnectedLsps(cwd: string, callback: (servers: string[]) => void): void {
  execFile("ps", ["-axo", "pid=,ppid=,command="], { timeout: 1500 }, (error, stdout) => {
    if (error) return;
    const processes = stdout.split("\n").flatMap((line) => {
      const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] }] : [];
    });
    const descendants = new Set<number>([process.pid]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const processInfo of processes) {
        if (descendants.has(processInfo.ppid) && !descendants.has(processInfo.pid)) {
          descendants.add(processInfo.pid);
          changed = true;
        }
      }
    }
    const commands = processes.filter((entry) => descendants.has(entry.pid)).map((entry) => entry.command);
    const active = configuredLsps(cwd)
      .filter((server) => {
        const executable = basename(server.bin);
        return commands.some((command) => command.includes(executable) || command.includes(server.id));
      })
      .map((server) => server.id)
      .sort();
    callback(active);
  });
}

export function renderSidebar(state: SidebarState, width = SIDEBAR_WIDTH, filesExpanded = false): string[] {
  const lines: string[] = [];
  lines.push(...wrapSidebarTitle(state.title, width).map((line) => bold(color("accent", line))));
  lines.push("");

  lines.push(...section("Context"));
  const percent = state.contextPercent === null
    ? ""
    : ` · ${color(contextPressureToken(state.contextPercent), `${Math.round(state.contextPercent)}% used`)}`;
  lines.push(...wrapSidebarItem(`${formatTokens(state.contextTokens)} tokens${percent}`, " ", width));
  lines.push(...wrapSidebarItem(`$${state.cost.toFixed(2)} spent · ${state.turns} turns · ${formatDuration(Date.now() - state.startedAt)}`, " ", width));
  lines.push("");

  lines.push(...section("Performance"));
  lines.push(...wrapSidebarItem(`${formatTokens(state.inputTokens)} in · ${formatTokens(state.outputTokens)} out`, " ", width));
  const cacheBase = state.inputTokens + state.cacheReadTokens;
  const cacheHit = cacheBase > 0 ? Math.round((state.cacheReadTokens / cacheBase) * 100) : 0;
  const speed = state.lastTokensPerSecond === null ? "—" : `${state.lastTokensPerSecond} tok/s`;
  lines.push(...wrapSidebarItem(`${cacheHit}% cache hit · ${speed}`, " ", width));

  if (state.mcpServers.length > 0) {
    lines.push("");
    const active = state.mcpServers.filter((server) => server.connected).length;
    lines.push(...section(`MCP (${active}/${state.mcpServers.length})`));
    for (const server of state.mcpServers) {
      const dot = color(server.connected ? "success" : "dim", "•");
      lines.push(...wrapSidebarItem(server.name, ` ${dot} `, width));
    }
  }

  if (state.lspServers.length > 0) {
    lines.push("");
    lines.push(...section(`LSP (${state.lspServers.length})`));
    for (const server of state.lspServers) lines.push(...wrapSidebarItem(server, ` ${color("success", "•")} `, width));
  }

  if (state.todos.length > 0) {
    lines.push("");
    const completed = state.todos.filter((todo) => todo.status === "completed").length;
    lines.push(...section(`Todo (${completed}/${state.todos.length})`));
    for (const todo of state.todos) {
      const glyph = todo.status === "completed"
        ? color("success", "✓")
        : todo.status === "in_progress" ? color("warning", "◐") : dim("○");
      const content = todo.status === "completed" ? dim(todo.content) : todo.content;
      lines.push(...wrapTodoItem(content, ` ${glyph} `, width));
    }
  }

  if (state.modifiedFiles.length > 0) {
    lines.push("");
    lines.push(...section("Modified Files"));
    const files = filesExpanded ? state.modifiedFiles : state.modifiedFiles.slice(0, MAX_FILES);
    for (const file of files) {
      const stats = file.added === null ? "" : ` ${color("success", `+${file.added}`)} ${color("error", `-${file.removed}`)}`;
      lines.push(...wrapSidebarItem(`${file.path}${stats}`, " ", width));
    }
    if (state.modifiedFiles.length > MAX_FILES) {
      const label = filesExpanded ? "− Show fewer files" : `+${state.modifiedFiles.length - MAX_FILES} more files`;
      lines.push(...wrapSidebarItem(color("accent", label), " ", width));
    }
  }

  return lines;
}

export default function sidebar(pi: any): void {
  let visibility: VisibilityMode = "auto";
  let tui: any = null;
  let compositor: ResponsiveSidebarCompositor | null = null;
  let repaint: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let fileTimer: ReturnType<typeof setInterval> | null = null;
  let unsubscribeMcp: (() => void) | null = null;
  let modifiedRefresh = 0;
  let sessionGeneration = 0;
  let touchedPaths = new Set<string>();
  const pendingPaths = new Map<string, string[]>();
  const pendingSnapshots = new Map<string, ModifiedFile[]>();
  let messageStartedAt: number | null = null;
  let filesExpanded = false;
  let fileToggleRow = -1;
  let state: SidebarState = {
    title: "New session",
    cwd: process.cwd(),
    contextTokens: 0,
    contextPercent: null,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cost: 0,
    turns: 0,
    startedAt: Date.now(),
    lastTokensPerSecond: null,
    todos: [],
    modifiedFiles: [],
    mcpServers: [],
    lspServers: [],
  };

  const updateContext = (ctx: any) => {
    state.cwd = ctx?.cwd ?? state.cwd;
    const usage = ctx?.getContextUsage?.();
    if (typeof usage?.tokens === "number") state.contextTokens = usage.tokens;
    if (typeof usage?.percent === "number") state.contextPercent = usage.percent;
  };

  const updateDynamicStatus = () => {
    const generation = sessionGeneration;
    state.mcpServers = mcpStatus(pi);
    pollConnectedLsps(state.cwd, (servers) => {
      if (generation !== sessionGeneration) return;
      if (servers.join("\0") === state.lspServers.join("\0")) return;
      state.lspServers = servers;
      repaint?.();
    });
  };

  const updateModifiedFiles = () => {
    const generation = sessionGeneration;
    const refresh = ++modifiedRefresh;
    refreshModifiedFiles(state.cwd, touchedPaths, (files) => {
      if (generation !== sessionGeneration || refresh !== modifiedRefresh) return;
      state.modifiedFiles = files;
      repaint?.();
    });
  };

  const persistTouchedPaths = () => {
    pi.appendEntry?.(SESSION_FILES_ENTRY, { paths: [...touchedPaths].sort() });
  };

  pi.on("session_start", (_event: any, ctx: any) => {
    if (!ctx?.hasUI) return;
    sessionGeneration += 1;
    const branch = ctx.sessionManager?.getBranch?.() ?? [];
    touchedPaths = touchedPathsFromBranch(branch, ctx.cwd ?? process.cwd());
    pendingPaths.clear();
    pendingSnapshots.clear();
    filesExpanded = false;
    fileToggleRow = -1;
    state = {
      ...state,
      title: ctx.sessionManager?.getSessionName?.() ?? "New session",
      cwd: ctx.cwd ?? process.cwd(),
      contextTokens: 0,
      contextPercent: null,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cost: 0,
      turns: 0,
      startedAt: Date.now(),
      lastTokensPerSecond: null,
      todos: todosFromBranch(branch),
      modifiedFiles: [],
      mcpServers: mcpStatus(pi),
      lspServers: [],
    };
    for (const entry of branch) {
      const message = entry?.type === "message" ? entry.message : null;
      if (message?.role === "user") state.turns += 1;
      if (message?.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") continue;
      state.inputTokens += message.usage?.input ?? 0;
      state.outputTokens += message.usage?.output ?? 0;
      state.cacheReadTokens += message.usage?.cacheRead ?? 0;
      state.cacheWriteTokens += message.usage?.cacheWrite ?? 0;
      state.cost += message.usage?.cost?.total ?? 0;
    }
    updateContext(ctx);
    updateDynamicStatus();
    updateModifiedFiles();

    ctx.ui.setWidget("local-sidebar", (widgetTui: any, theme: any) => {
      piTheme = theme;
      tui = widgetTui;
      compositor = new ResponsiveSidebarCompositor(
        widgetTui,
        (width) => {
          const lines = renderSidebar(state, width, filesExpanded);
          fileToggleRow = lines.findIndex((line) => line.includes("more files") || line.includes("Show fewer files"));
          return lines;
        },
        (width) => {
          const cwd = state.cwd.startsWith(homedir()) ? `~${state.cwd.slice(homedir().length)}` : state.cwd;
          return wrapSidebarItem(dim(cwd), " ", width);
        },
        (columns) => shouldShowSidebar(columns, visibility),
        (row) => {
          if (row !== fileToggleRow) return false;
          filesExpanded = !filesExpanded;
          repaint?.();
          return true;
        },
      );
      compositor.install();
      repaint = () => compositor?.paint();
      return {
        render: () => [],
        invalidate() {},
        dispose() {
          compositor?.dispose();
          compositor = null;
          repaint = null;
          tui = null;
        },
      };
    }, { placement: "belowEditor" });

    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      updateDynamicStatus();
      repaint?.();
    }, 5000);
    if (fileTimer) clearInterval(fileTimer);
    fileTimer = setInterval(updateModifiedFiles, 2500);

    if (pi.events) {
      unsubscribeMcp?.();
      unsubscribeMcp = pi.events.on("pi-mcp-adapter/status/v1", () => {
        state.mcpServers = mcpStatus(pi);
        repaint?.();
      });
    }
  });

  pi.on("session_info_changed", (event: any) => {
    state.title = event?.name || "New session";
    repaint?.();
  });

  pi.on("before_agent_start", (_event: any, ctx: any) => {
    updateContext(ctx);
    state.turns += 1;
    updateModifiedFiles();
    repaint?.();
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    const generation = sessionGeneration;
    const tool = String(event?.toolName ?? "");
    if (!MUTATING_TOOLS.has(tool)) return;
    const callId = String(event?.toolCallId ?? event?.id ?? "");
    if (!callId) return;
    const paths = pathsFromToolCall(tool, event?.input, ctx?.cwd ?? state.cwd);
    const snapshot = await collectModifiedFiles(state.cwd, null);
    if (generation !== sessionGeneration) return;
    pendingPaths.set(callId, paths);
    pendingSnapshots.set(callId, snapshot);
  });

  pi.on("message_start", (event: any) => {
    if (event?.message?.role === "assistant") messageStartedAt = Date.now();
  });

  pi.on("message_end", (event: any, ctx: any) => {
    const message = event?.message;
    if (message?.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted") return;
    const usage = message.usage ?? {};
    state.inputTokens += usage.input ?? 0;
    state.outputTokens += usage.output ?? 0;
    state.cacheReadTokens += usage.cacheRead ?? 0;
    state.cacheWriteTokens += usage.cacheWrite ?? 0;
    state.cost += usage.cost?.total ?? 0;
    if (messageStartedAt && (usage.output ?? 0) > 0) {
      const seconds = Math.max(0.001, (Date.now() - messageStartedAt) / 1000);
      state.lastTokensPerSecond = Math.round(usage.output / seconds);
    }
    messageStartedAt = null;
    updateContext(ctx);
    repaint?.();
  });

  pi.on("turn_end", (_event: any, ctx: any) => {
    updateContext(ctx);
    updateModifiedFiles();
    updateDynamicStatus();
    repaint?.();
  });

  pi.on("tool_result", async (event: any) => {
    const generation = sessionGeneration;
    const tool = String(event?.toolName ?? "");
    if (/todo/i.test(tool)) {
      state.todos = parseTodos(event?.details) ?? state.todos;
    }
    const callId = String(event?.toolCallId ?? event?.id ?? "");
    const directPaths = pendingPaths.get(callId) ?? [];
    const before = pendingSnapshots.get(callId) ?? [];
    pendingPaths.delete(callId);
    pendingSnapshots.delete(callId);
    if (!event?.isError && MUTATING_TOOLS.has(tool)) {
      const after = await collectModifiedFiles(state.cwd, null);
      if (generation !== sessionGeneration) return;
      for (const path of directPaths) touchedPaths.add(path);
      for (const path of changedModifiedPaths(before, after)) touchedPaths.add(path);
      persistTouchedPaths();
      updateModifiedFiles();
    }
    repaint?.();
  });

  pi.on("session_shutdown", () => {
    sessionGeneration += 1;
    if (timer) clearInterval(timer);
    timer = null;
    if (fileTimer) clearInterval(fileTimer);
    fileTimer = null;
    unsubscribeMcp?.();
    unsubscribeMcp = null;
  });

  const setVisibility = (mode: VisibilityMode, ctx: any) => {
    visibility = mode;
    pi.events?.emit?.(EVENTS.sidebarMode, { mode });
    tui?.requestRender?.();
    ctx?.ui?.notify?.(`Sidebar: ${mode}`, "info");
  };

  pi.registerCommand("sidebar", {
    description: "Control sidebar: /sidebar auto | show | hide | status",
    handler: async (args: string, ctx: any) => {
      const command = args?.trim().toLowerCase();
      if (command === "auto" || command === "show" || command === "hide") {
        setVisibility(command, ctx);
        return;
      }
      if (command === "status") {
        ctx?.ui?.notify?.(`Sidebar: ${visibility}; auto threshold: >120 columns`, "info");
        return;
      }
      const rawColumns = compositor?.getRawColumns() ?? 0;
      const visible = shouldShowSidebar(rawColumns, visibility);
      setVisibility(visible ? "hide" : "show", ctx);
    },
  });

  // Leave ctrl+shift+s to pi-web-access.
  pi.registerShortcut("ctrl+shift+b", {
    description: "Toggle sidebar",
    handler: async (ctx: any) => {
      const rawColumns = compositor?.getRawColumns() ?? 0;
      const visible = shouldShowSidebar(rawColumns, visibility);
      setVisibility(visible ? "hide" : "show", ctx);
    },
  });

  pi.events?.on?.(EVENTS.todoUpdated, (event: any) => {
    state.todos = parseTodos(event) ?? [];
    repaint?.();
  });
}
