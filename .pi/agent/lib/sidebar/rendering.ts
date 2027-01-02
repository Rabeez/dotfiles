import { homedir } from "node:os";
import { replaceControlCharacters, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { UI_COLORS, type UIColorRole } from "../visual-polish/colors.ts";
import { disclosure } from "../visual-polish/disclosure.ts";
import { contextPressureToken, usagePercentLabel } from "../visual-polish/usage-colors.ts";
import { providerUsageDetailToken } from "../visual-polish/provider-usage.ts";
import type { SidebarState } from "./state.ts";
import type { ModifiedFile } from "./modified-files.ts";

export type SidebarSection = "context" | "performance" | "mcp" | "todo" | "lsp" | "files";
export const DEFAULT_SECTIONS: Record<SidebarSection, boolean> = {
  context: true, performance: false, mcp: false, todo: true, lsp: false, files: false,
};
export const FOLDER_ICON = "";
const tokens = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(Math.round(n));
function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

/** Every wrapped header or file row inherits the corresponding hit target. */
export function renderSidebarLayout(state: SidebarState, width = 41, overrides: Partial<Record<SidebarSection, boolean>> = {}, theme?: any) {
  width = Math.max(1, Math.floor(width));
  const expanded = { ...DEFAULT_SECTIONS, ...overrides };
  const lines: string[] = [];
  const headings = new Map<number, SidebarSection>();
  const files = new Map<number, ModifiedFile>();
  const color = (role: UIColorRole, text: string): string => theme?.fg?.(UI_COLORS[role], text) ?? text;
  const bold = (text: string): string => theme?.bold?.(text) ?? text;
  const wrap = (content: string, prefix = " "): string[] => {
    const fittedPrefix = truncateToWidth(prefix, Math.max(0, width - 1), "");
    const indent = " ".repeat(visibleWidth(fittedPrefix));
    return wrapTextWithAnsi(content, Math.max(1, width - visibleWidth(fittedPrefix)))
      .map((line, index) => (index ? indent : fittedPrefix) + line);
  };
  const heading = (id: SidebarSection, label: string, summary = "", summaryRole: UIColorRole = "muted", toggle = true) => {
    lines.push("");
    const title = bold(color("secondary", label)) + (summary ? color(summaryRole, ` · ${summary}`) : "");
    const rows = wrap(title, toggle ? `${color("secondary", disclosure(expanded[id]))} ` : "  ");
    for (const row of rows) { if (toggle) headings.set(lines.length, id); lines.push(row); }
  };
  lines.push(...wrapTextWithAnsi(state.title.trim() || "New session", Math.max(1, width - 2)).map((line) => bold(color("primary", line))));
  const titleRows = lines.length;
  const home = homedir();
  const cwd = state.cwd === home ? "~" : state.cwd.startsWith(home + "/") ? "~" + state.cwd.slice(home.length) : state.cwd;
  lines.push(...wrap(color("subtle", cwd), `${color("subtle", FOLDER_ICON)} `));

  heading("context", "Context", expanded.context ? "" : state.contextPercent === null ? tokens(state.contextTokens) + " tokens" : usagePercentLabel(state.contextPercent, "context"));
  if (expanded.context) {
    const percent = state.contextPercent === null ? "" : ` · ${color(contextPressureToken(state.contextPercent), usagePercentLabel(state.contextPercent, "context") + " used")}`;
    lines.push(...wrap(`${tokens(state.contextTokens)} tokens${percent}`));
    for (const detail of state.providerUsage ?? []) {
      // Omit the rolling dollar-spend summary, not quota windows or session cost.
      if (/^5h:\s*\$[^·]+·\s*wk:\s*\$[^·]+·\s*mo:\s*\$/i.test(detail)) continue;
      lines.push(...wrap(color(providerUsageDetailToken(detail), detail)));
    }
    lines.push(...wrap(`$${state.cost.toFixed(2)} spent · ${state.turns} turns · ${duration(Date.now() - state.startedAt)}`));
  }

  const cacheBase = state.inputTokens + state.cacheReadTokens;
  const cacheHit = cacheBase > 0 ? Math.round(state.cacheReadTokens / cacheBase * 100) : 0;
  const speed = state.lastTokensPerSecond === null ? null : `${state.lastTokensPerSecond} tok/s`;
  const perf = state.performanceStatuses ?? [];
  heading("performance", "Performance", perf.join(" · ") || speed || `${cacheHit}% cache`);
  if (expanded.performance) {
    lines.push(...wrap(`${tokens(state.inputTokens)} in · ${tokens(state.outputTokens)} out`));
    lines.push(...wrap(`${cacheHit}% cache hit${speed ? ` · ${speed}` : ""}`));
    lines.push(...wrap(`${tokens(state.cacheReadTokens)} cache read · ${tokens(state.cacheWriteTokens)} cache write`));
    for (const status of perf) lines.push(...wrap(color("muted", status)));
  }

  const ready = state.mcpServers.filter((server) => server.connected).length;
  const mcpCount = state.mcpServers.length;
  const awaitingStatus = mcpCount > 0 && state.mcpServers.every((server) => server.state === "unknown");
  if (!mcpCount) heading("mcp", "MCP", "No servers configured", "subtle", false);
  else heading("mcp", "MCP", awaitingStatus ? `${mcpCount} configured · unverified` : `${ready}/${mcpCount} ready`);
  if (mcpCount && expanded.mcp) {
    if (awaitingStatus) lines.push(...wrap(color("muted", "Live status unavailable. Restart Pi if this persists.")));
    for (const server of state.mcpServers) {
      const status = server.state ?? "unknown";
      const role = server.connected ? "success" : /failed|needs-auth/.test(status) ? "warning" : "subtle";
      lines.push(...wrap(`${server.name} ${color("subtle", `· ${status}`)}`, ` ${color(role, "•")} `));
    }
  }

  if (state.todos.length) {
    const completed = state.todos.filter((todo) => todo.status === "completed").length;
    heading("todo", "Todo", `${completed}/${state.todos.length}`);
    if (expanded.todo) {
      for (const todo of state.todos) {
        const glyph = todo.status === "completed" ? color("success", "✓") : todo.status === "in_progress" ? color("warning", "◐") : color("subtle", "○");
        lines.push(...wrap(todo.status === "completed" ? color("subtle", todo.content) : todo.content, ` ${glyph} `));
      }
    }
  }

  const disconnected = state.disconnectedLspServers ?? [];
  const attached = state.lspServers.length;
  if (attached || disconnected.length) {
    const summary = [attached ? `${attached} attached` : "", disconnected.length ? `${disconnected.length} disconnected` : ""].filter(Boolean).join(" · ");
    heading("lsp", "LSP", summary, disconnected.length ? "warning" : "muted");
    if (expanded.lsp) {
      for (const server of state.lspServers) lines.push(...wrap(server, ` ${color("success", "•")} `));
      for (const server of disconnected) lines.push(...wrap(`${server} · disconnected`, ` ${color("warning", "•")} `));
    }
  }
  if (state.modifiedFiles.length) {
    heading("files", "Modified Files", String(state.modifiedFiles.length));
    if (expanded.files) {
      for (const file of state.modifiedFiles) {
        const added = file.added ? ` ${color("success", `+${file.added}`)}` : "";
        const removed = file.removed ? ` ${color("error", `−${file.removed}`)}` : "";
        const stats = added + removed;
        for (const row of wrap(replaceControlCharacters(file.path) + stats)) {
          files.set(lines.length, file);
          lines.push(row);
        }
      }
    }
  }
  return { lines: lines.map((line) => truncateToWidth(line, width, "…")), titleRows, headings, files };
}

export function renderSidebar(state: SidebarState, width = 41, sections: Partial<Record<SidebarSection, boolean>> = {}, theme?: any): string[] {
  return renderSidebarLayout(state, width, sections, theme).lines;
}
