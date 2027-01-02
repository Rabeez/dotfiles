import { UI_COLORS, type UIColorRole } from "../lib/visual-polish/colors.ts";
import { installChatScrollbar } from "../lib/visual-polish/ui-hooks.ts";
import { ACTIVE_PROMPT_HEIGHT, ActivePromptStrip } from "../lib/visual-polish/active-prompt.ts";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  HStack,
  ScrollView,
  Spacer,
  visibleWidth as tuiVisibleWidth,
  VStack,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { EVENTS, type SidebarMode } from "../lib/contracts/events.ts";
import { SIDEBAR_SHORTCUT } from "../lib/keybinding-display.ts";
import {
  pathsFromToolResult,
  refreshModifiedFiles,
  touchedPathsFromBranch,
  type ModifiedFile,
} from "../lib/sidebar/modified-files.ts";
import { showFileDiff } from "../lib/sidebar/diff-overlay.ts";
import { parseTodos, todosFromBranch } from "../lib/todo/state.ts";
import type { SidebarState } from "../lib/sidebar/state.ts";
import { installTranscriptCache } from "../lib/sidebar/transcript-cache.ts";
import { copySessionId } from "../lib/sessions/operations.ts";
import { renderSidebarLayout, DEFAULT_SECTIONS, type SidebarSection } from "../lib/sidebar/rendering.ts";
export { renderSidebar } from "../lib/sidebar/rendering.ts";
export { contextPressureToken } from "../lib/visual-polish/usage-colors.ts";

export { renderTodoList } from "../lib/todo/rendering.ts";

const SIDEBAR_WIDTH = 41;
const MIN_TERMINAL_WIDTH = 121;
const FILE_REFRESH_DELAY_MS = 150;
const LAYOUT_NODE = Symbol.for("@earendil-works/pi-tui/layout-node");

type VisibilityMode = SidebarMode;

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

function color(name: UIColorRole, text: string): string {
  try {
    return piTheme?.fg?.(UI_COLORS[name], text) ?? text;
  } catch {
    return text;
  }
}

function dim(text: string): string {
  return color("subtle", text);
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

function withPromptSelection(root: any): any {
  // Pi 1.6's fullscreen root is [primary transcript, dock]. Its editor slot
  // uniquely has a three-row minimum. Keep the same editor container so focus,
  // autocomplete and Pi's inline dialogs still use the native input routing.
  const layout = root[LAYOUT_NODE]?.();
  const dock = layout?.entries?.[1]?.component?.[LAYOUT_NODE]?.();
  if (layout?.type !== "vstack" || layout.entries.length !== 2 ||
      layout.entries[0].component.primary !== true || dock?.type !== "vstack") return root;
  const editorSlots = dock.entries.filter((entry: any) => entry.minSize === 3);
  if (editorSlots.length !== 1) return root;
  const [editorSlot] = editorSlots;
  // The native selection engine scopes drag, highlight and copy to the view
  // where a selection starts; without one it uses whole terminal rows.
  const prompt = new ScrollView(editorSlot.component, { scrollbar: "hidden" });
  const boundedDock = new VStack(dock.entries.map((entry: any) =>
    entry === editorSlot ? { ...entry, component: prompt } : entry), { gap: dock.gap });
  const boundedRoot = new VStack([layout.entries[0], { ...layout.entries[1], component: boundedDock }], { gap: layout.gap });
  for (const component of [prompt, boundedDock, boundedRoot]) useNativeLayoutMouseRouting(component);
  return boundedRoot;
}

export class ResponsiveSidebarCompositor {
  private tui: any;
  private terminal: any;
  private renderSidebar: (width: number) => string[];
  private renderFooter: (width: number) => string[];
  private isVisible: (columns: number) => boolean;
  private onContentClick?: (row: number) => boolean;
  private activePrompt?: ActivePromptStrip;
  private originalRoot: any;
  private restoreTranscript?: () => void;
  private sidebarComponents: object[] = [];
  private sidebarRows?: { width: number; second: number; lines: string[] };
  private restoreChatScrollbar?: () => void;
  private installedRoot: any;
  private scrollView: ScrollView | null = null;
  private disposed = false;

  constructor(
    tui: any,
    renderSidebar: (width: number) => string[],
    renderFooter: (width: number) => string[],
    isVisible: (columns: number) => boolean,
    onContentClick?: (row: number) => boolean,
    activePrompt?: ActivePromptStrip,
  ) {
    this.tui = tui;
    this.terminal = tui.terminal;
    this.renderSidebar = renderSidebar;
    this.renderFooter = renderFooter;
    this.isVisible = isVisible;
    this.onContentClick = onContentClick;
    this.activePrompt = activePrompt;
  }

  install(): void {
    if (this.tui.mode !== "fullscreen" || typeof this.tui.setLayoutRoot !== "function") return;
    this.originalRoot = this.tui.layoutRoot;
    if (!this.originalRoot) return;
    this.restoreTranscript = installTranscriptCache(this.originalRoot);
    this.restoreChatScrollbar = installChatScrollbar(this.originalRoot);

    const content = {
      render: (width: number) => {
        // The elapsed-time label can change even without a sidebar event.
        const second = Math.floor(Date.now() / 1000);
        if (this.sidebarRows?.width !== width || this.sidebarRows.second !== second) {
          this.sidebarRows = { width, second, lines: this.renderSidebar(width) };
        }
        return this.sidebarRows.lines;
      },
      handleMouse: (event: any) => {
        if (event.type !== "click" || event.button !== "left" || !this.onContentClick?.(event.y)) return undefined;
        return { handled: true, render: true };
      },
      invalidate: () => { this.sidebarRows = undefined; },
    };
    const footer = {
      render: (width: number) => this.renderFooter(width),
      invalidate() {},
    };
    this.sidebarComponents = [content, footer];
    if (this.activePrompt) this.sidebarComponents.push(this.activePrompt);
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
      scrollbarThumbStyle: (text) => color("primary", text),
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
    let main = withPromptSelection(this.originalRoot);
    const pin = this.activePrompt;
    if (pin) {
      // Match the chat/editor's inner padding, in addition to the outer window margins.
      const paddedPin = new HStack([
        { component: new Spacer(1), basis: 1, shrink: 0 },
        { component: pin, basis: 0, grow: 1, minSize: 1 },
        { component: new Spacer(1), basis: 1, shrink: 0 },
      ]);
      useNativeLayoutMouseRouting(paddedPin);
      // The strip lives outside the conversation ScrollView so it cannot scroll away.
      main = new VStack([
        { component: paddedPin, basis: ACTIVE_PROMPT_HEIGHT, shrink: 0, visible: ({ width, height }) => width >= 3 && height >= 9 && pin.visible },
        { component: main, basis: 0, grow: 1, minSize: 1 },
      ]);
      useNativeLayoutMouseRouting(main);
    }
    this.installedRoot = new HStack([
      { component: new Spacer(1), basis: 1, shrink: 0 },
      { component: main, basis: 0, grow: 1, minSize: 1 },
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
    this.sidebarRows = undefined;
    if (this.disposed) return;
    // Reuse the last frame exactly as wheel scrolling does, except for our
    // own rows. Never clear Pi's contentChanged flag: pending input wins.
    const cache = this.tui.currentLayout?.renderCache;
    if (cache instanceof Map && typeof this.tui.requestViewRender === "function") {
      for (const component of this.sidebarComponents) cache.delete(component);
      this.tui.requestViewRender();
    } else {
      this.tui.requestRender?.();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.installedRoot && this.tui.layoutRoot === this.installedRoot) this.tui.setLayoutRoot(this.originalRoot);
    this.restoreTranscript?.();
    this.restoreChatScrollbar?.();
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

// Until the native status bridge reports readiness, configured names are unknown,
// never inferred healthy from tool registrations or an unrelated process.
function mcpStatus(): SidebarState["mcpServers"] {
  return configuredMcpNames().map((name) => ({ name, connected: false, state: "unknown" }));
}

export default function sidebar(pi: any): void {
  let visibility: VisibilityMode = "auto";
  let tui: any = null;
  let compositor: ResponsiveSidebarCompositor | null = null;
  let repaint: (() => void) | null = null;
  let fileTimer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribers: Array<() => void> = [];
  let latestMcp: SidebarState["mcpServers"] | undefined;
  const seenLsp = new Map<string, { serverId: string; root: string }>();
  let unsubscribeUsage: (() => void) | null = null;
  let sessionGeneration = 0;
  let scanningFiles = false;
  let fileRefreshQueued = false;
  let touchedPaths = new Set<string>();
  let messageStartedAt: number | null = null;
  let sections = { ...DEFAULT_SECTIONS };
  let titleRows = 0;
  let sectionRows = new Map<number, SidebarSection>();
  let fileRows = new Map<number, ModifiedFile>();
  let activeDiff: AbortController | undefined;
  let activePrompt: ActivePromptStrip | undefined;
  const closeDiff = () => {
    activeDiff?.abort();
    activeDiff = undefined;
  };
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
    const provider = ctx?.model?.provider;
    if (provider !== state.provider) state.providerUsage = [];
    state.provider = provider;
    const usage = ctx?.getContextUsage?.();
    state.contextTokens = usage?.tokens ?? 0;
    state.contextPercent = usage?.percent ?? null;
  };

  const updateModifiedFiles = () => {
    if (scanningFiles) {
      fileRefreshQueued = true;
      return;
    }
    const generation = sessionGeneration;
    scanningFiles = true;
    refreshModifiedFiles(state.cwd, new Set(touchedPaths), (files) => {
      if (generation !== sessionGeneration) return;
      scanningFiles = false;
      // A failed scan is not an empty worktree. Keep the last good snapshot.
      if (files !== null && JSON.stringify(files) !== JSON.stringify(state.modifiedFiles)) {
        state.modifiedFiles = files;
        repaint?.();
      }
      if (fileRefreshQueued) {
        fileRefreshQueued = false;
        updateModifiedFiles();
      }
    });
  };

  const scheduleFileRefresh = () => {
    if (!touchedPaths.size) return;
    clearTimeout(fileTimer);
    fileTimer = setTimeout(() => {
      fileTimer = undefined;
      updateModifiedFiles();
    }, FILE_REFRESH_DELAY_MS);
    fileTimer.unref();
  };

  const resetFileScan = () => {
    clearTimeout(fileTimer);
    fileTimer = undefined;
    sessionGeneration += 1;
    scanningFiles = fileRefreshQueued = false;
  };

  const toggleSection = (section: SidebarSection) => {
    sections[section] = !sections[section];
    if (section === "files" && sections.files) scheduleFileRefresh();
    repaint?.();
  };

  const subscribe = (name: string, handler: (event: any) => void) => {
    const off = pi.events?.on?.(name, handler);
    if (typeof off === "function") unsubscribers.push(off);
  };
  subscribe(EVENTS.performance, (event) => {
    state.performanceStatuses = Array.isArray(event?.statuses) ? event.statuses.filter((s: unknown) => typeof s === "string") : [];
    repaint?.();
  });
  subscribe(EVENTS.mcpStatus, (event) => {
    if (event?.version !== 1 || !Array.isArray(event.servers)) return;
    latestMcp = event.servers.filter((s: any) => typeof s?.name === "string").map((s: any) => ({ name: s.name, state: String(s.state ?? "unknown"), connected: s.state === "connected" }));
    if (JSON.stringify(latestMcp) === JSON.stringify(state.mcpServers)) return;
    state.mcpServers = latestMcp!;
    repaint?.();
  });
  subscribe(EVENTS.lspStatus, (event) => {
    if (event?.version !== 1 || !Array.isArray(event.servers)) return;
    const attached = new Set<string>();
    for (const server of event.servers) {
      if (typeof server?.serverId !== "string" || typeof server.root !== "string" || server.state !== "attached") continue;
      const key = JSON.stringify([server.serverId, server.root]);
      seenLsp.set(key, { serverId: server.serverId, root: server.root });
      attached.add(key);
    }
    const nameCounts = new Map<string, number>();
    for (const { serverId } of seenLsp.values()) nameCounts.set(serverId, (nameCounts.get(serverId) ?? 0) + 1);
    const live: string[] = [];
    const disconnected: string[] = [];
    for (const [key, { serverId, root }] of seenLsp) {
      (attached.has(key) ? live : disconnected).push(nameCounts.get(serverId) === 1 ? serverId : `${serverId} · ${root}`);
    }
    live.sort();
    disconnected.sort();
    if (JSON.stringify(live) === JSON.stringify(state.lspServers) &&
        JSON.stringify(disconnected) === JSON.stringify(state.disconnectedLspServers ?? [])) return;
    state.lspServers = live;
    state.disconnectedLspServers = disconnected;
    repaint?.();
  });

  pi.on("session_start", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    resetFileScan();
    const branch = ctx.sessionManager?.getBranch?.() ?? [];
    touchedPaths = touchedPathsFromBranch(branch, ctx.cwd ?? process.cwd());
    sections = { ...DEFAULT_SECTIONS };
    titleRows = 0;
    sectionRows.clear();
    fileRows.clear();
    closeDiff();
    state = {
      ...state,
      title: ctx.sessionManager?.getSessionName?.() ?? "New session",
      cwd: ctx.cwd ?? process.cwd(),
      contextTokens: 0,
      contextPercent: null,
      provider: ctx.model?.provider,
      providerUsage: [],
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
      mcpServers: latestMcp ?? mcpStatus(),
      performanceStatuses: [],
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
    unsubscribeUsage?.();
    unsubscribeUsage = pi.events?.on?.(EVENTS.providerUsage, (event: any) => {
      if (event?.provider !== state.provider) return;
      state.providerUsage = Array.isArray(event.details) ? event.details.filter((line: unknown) => typeof line === "string") : [];
      repaint?.();
    }) ?? null;
    // Seed the view once; subsequent transitions are pushed by the bridges.
    pi.events?.emit?.(EVENTS.lspStatusRequest, {});
    pi.events?.emit?.(EVENTS.mcpStatusRequest, {});
    scheduleFileRefresh();

    ctx.ui.setWidget("local-sidebar", (widgetTui: any, theme: any) => {
      piTheme = theme;
      tui = widgetTui;
      const pin = widgetTui.mode === "fullscreen"
        ? new ActivePromptStrip(ctx.ui, () => pi.getThinkingLevel?.() ?? "off", () => widgetTui.requestRender())
        : undefined;
      activePrompt = pin;
      pin?.restore(branch);
      compositor = new ResponsiveSidebarCompositor(
        widgetTui,
        (width) => {
          const layout = renderSidebarLayout(state, width, sections, piTheme);
          titleRows = layout.titleRows;
          sectionRows = layout.headings;
          fileRows = layout.files;
          return layout.lines;
        },
        () => [],
        (columns) => shouldShowSidebar(columns, visibility),
        (row) => {
          if (row >= 0 && row < titleRows) {
            void copySessionId(ctx);
            return true;
          }
          const file = fileRows.get(row);
          if (file && ctx.ui.custom) {
            if (!activeDiff) {
              const request = activeDiff = new AbortController();
              void showFileDiff(ctx.ui, state.cwd, file, request.signal).catch(() => {
                if (!request.signal.aborted) ctx.ui.notify("Unable to open file diff", "error");
              }).finally(() => {
                if (activeDiff === request) activeDiff = undefined;
              });
            }
            return true;
          }
          const section = sectionRows.get(row);
          if (!section) return false;
          toggleSection(section);
          return true;
        },
        pin,
      );
      compositor.install();
      repaint = () => compositor?.paint();
      return {
        render: () => [],
        invalidate() {},
        dispose() {
          pin?.reset();
          if (activePrompt === pin) activePrompt = undefined;
          closeDiff();
          compositor?.dispose();
          compositor = null;
          repaint = null;
          tui = null;
        },
      };
    }, { placement: "belowEditor" });

  });

  pi.on("session_info_changed", (event: any) => {
    state.title = event?.name || "New session";
    repaint?.();
  });

  pi.on("model_select", (_event: any, ctx: any) => {
    updateContext(ctx);
    repaint?.();
  });

  pi.on("before_agent_start", (_event: any, ctx: any) => {
    updateContext(ctx);
    state.turns += 1;
    scheduleFileRefresh();
    repaint?.();
  });

  pi.on("session_tree", (_event: any, ctx: any) => {
    const branch = ctx.sessionManager?.getBranch?.() ?? [];
    activePrompt?.restore(branch);
    resetFileScan();
    touchedPaths = touchedPathsFromBranch(branch, ctx.cwd ?? state.cwd);
    state.modifiedFiles = [];
    updateContext(ctx);
    scheduleFileRefresh();
    repaint?.();
  });

  pi.on("session_compact", (_event: any, ctx: any) => {
    updateContext(ctx);
    repaint?.();
  });

  pi.on("message_start", (event: any) => {
    if (event?.message?.role === "assistant") messageStartedAt = Date.now();
    // This only fires for a queued prompt once it actually enters the run.
    else if (event?.message?.role === "user") activePrompt?.accept(event.message);
  });

  pi.on("thinking_level_select", () => { if (activePrompt?.visible) repaint?.(); });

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
    repaint?.();
  });

  pi.on("tool_result", (event: any, ctx: any) => {
    if (/todo/i.test(event?.toolName ?? "")) {
      state.todos = parseTodos(event?.details) ?? state.todos;
    }
    const paths = pathsFromToolResult(event, event?.input, ctx?.cwd ?? state.cwd);
    for (const path of paths) touchedPaths.add(path);
    // Shell commands and child agents can change an already attributed path,
    // but must not add unrelated paths to the session's file list.
    if (paths.length || ["bash", "subagent"].includes(event?.toolName)) scheduleFileRefresh();
    repaint?.();
  });

  pi.on("session_shutdown", () => {
    activePrompt?.reset();
    closeDiff();
    resetFileScan();
    seenLsp.clear();
    state.lspServers = [];
    state.disconnectedLspServers = [];
    for (const unsubscribe of unsubscribers) unsubscribe();
    unsubscribers.length = 0;
    unsubscribeUsage?.();
    unsubscribeUsage = null;
  });

  const setVisibility = (mode: VisibilityMode, ctx: any) => {
    visibility = mode;
    pi.events?.emit?.(EVENTS.sidebarMode, { mode });
    if (shouldShowSidebar(compositor?.getRawColumns() ?? 0, mode)) scheduleFileRefresh();
    tui?.requestRender?.();
    ctx?.ui?.notify?.(`Sidebar: ${mode}`, "info");
  };

  const toggleVisibility = (ctx: any) => {
    const rawColumns = compositor?.getRawColumns() ?? 0;
    setVisibility(shouldShowSidebar(rawColumns, visibility) ? "hide" : "show", ctx);
  };

  subscribe(EVENTS.sidebarToggle, (event) => toggleVisibility(event?.ctx));

  pi.registerCommand("sidebar", {
    description: "Control sidebar: auto | show | hide | status | context | perf | mcp | todo | lsp | files",
    handler: async (args: string, ctx: any) => {
      const command = args?.trim().toLowerCase();
      const sectionAliases: Record<string, SidebarSection> = { context: "context", perf: "performance", performance: "performance", mcp: "mcp", todo: "todo", todos: "todo", lsp: "lsp", files: "files" };
      const section = sectionAliases[command];
      if (section) {
        toggleSection(section);
        return;
      }
      if (command === "auto" || command === "show" || command === "hide") {
        setVisibility(command, ctx);
        return;
      }
      if (command === "status") {
        ctx?.ui?.notify?.(`Sidebar: ${visibility}; auto threshold: >120 columns`, "info");
        return;
      }
      toggleVisibility(ctx);
    },
  });

  // Leave ctrl+shift+s to pi-web-access.
  pi.registerShortcut(SIDEBAR_SHORTCUT, {
    description: "Toggle sidebar",
    handler: async (ctx: any) => toggleVisibility(ctx),
  });

  subscribe(EVENTS.todoUpdated, (event) => {
    const todos = parseTodos(event);
    if (!todos) return;
    state.todos = todos;
    repaint?.();
  });
}
