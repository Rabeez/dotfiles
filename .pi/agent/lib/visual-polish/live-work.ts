import { getMarkdownTheme, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease, matchesKey, Markdown, ScrollView, truncateToWidth, visibleWidth,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { EVENTS } from "../contracts/events.ts";

export type AgentRow = {
  id: string;
  label: string;
  task: string;
  phase: "running" | "queued" | "waiting" | "failed" | "done" | "stopped";
  status: string;
};
export type WatcherRow = {
  id: string;
  kind: "watch" | "poll";
  label: string;
  target?: string;
  activity?: string;
  startedAt: number;
  deadlineAt: number;
  preview?: string[];
};
type Snapshot = {
  sessionId: string;
  agents: AgentRow[];
  watchers: WatcherRow[];
  openAgent(id?: string): Promise<void>;
  handled: boolean;
};
type Section = "agents" | "watchers";
type Target = { section: Section; id?: string; header?: boolean };
const WIDGET = "local-live-work";
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const AGENT_MARK = {
  running: ["", "accent"], queued: ["◦", "muted"], waiting: ["!", "warning"],
  failed: ["×", "error"], done: ["✓", "success"], stopped: ["■", "muted"],
} as const;

const primaryClick = (event: TuiMouseEvent) =>
  event.type === "click" && event.button === "left" && !event.shift && !event.ctrl && !event.alt;
const spinner = (now: number) => SPINNER[Math.floor(now / 120) % SPINNER.length];
const timer = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`;
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
};
const watcherState = (row: WatcherRow, now: number) =>
  now >= row.deadlineAt ? "Deadline reached" : row.kind === "watch" ? "Armed" : "Polling";

export class LiveWorkPanel {
  private collapsed = new Set<Section>(["agents", "watchers"]);
  private hitRows = new Map<number, { target: Target; width: number }>();

  private readonly options: {
    theme: Theme;
    getSnapshot: () => Snapshot | undefined;
    open: (section: Section, id?: string) => void;
    getRows: () => number;
    clock?: () => number;
  };

  constructor(options: LiveWorkPanel["options"]) { this.options = options; }

  render(width: number): string[] {
    this.hitRows.clear();
    const snapshot = this.options.getSnapshot();
    if (!snapshot || width <= 0) return [];
    const lines: string[] = [];
    const now = (this.options.clock ?? Date.now)();
    const t = this.options.theme;
    const maxRows = Math.max(2, Math.min(6, Math.floor(this.options.getRows() / 6)));
    const add = (line: string, target: Target) => {
      const text = truncateToWidth(line, width, "…");
      this.hitRows.set(lines.length, { target, width: visibleWidth(text) });
      lines.push(text);
    };
    const section = <T extends { id: string }>(name: Section, title: string, rows: T[], summary: string, renderRow: (row: T) => string) => {
      if (!rows.length) return;
      const collapsed = this.collapsed.has(name);
      add(` ${t.fg("accent", collapsed ? "▸" : "▾")} ${t.bold(title)} ${t.fg("muted", `· ${summary}`)}`, { section: name, header: true });
      if (collapsed) return;
      for (const row of rows.slice(0, maxRows)) add(renderRow(row), { section: name, id: row.id });
      if (rows.length > maxRows) add(t.fg("muted", `   +${rows.length - maxRows} more · Open fleet`), { section: name });
    };
    const agentSummary = ([["running", "running"], ["queued", "queued"], ["waiting", "need input"],
      ["done", "done"], ["failed", "failed"], ["stopped", "stopped"]] as const).flatMap(([phase, label]) => {
      const count = snapshot.agents.filter(row => row.phase === phase).length;
      return count ? [`${count} ${label}`] : [];
    }).join(" · ");
    const armed = snapshot.watchers.filter(row => row.kind === "watch").length;
    const polling = snapshot.watchers.length - armed;
    const watcherSummary = [armed ? `${armed} armed` : "", polling ? `${polling} polling` : ""].filter(Boolean).join(" · ");
    section("agents", "Subagents", snapshot.agents, agentSummary, (row) => {
      const [glyph, tone] = AGENT_MARK[row.phase];
      const mark = glyph || spinner(now);
      const task = row.task && row.task !== row.label ? t.fg("dim", ` · ${row.task}`) : "";
      return `   ${t.fg(tone, mark)} ${t.bold(row.label)} ${t.fg(tone, `· ${row.status}`)}${task}`;
    });
    section("watchers", "Watchers / polls", snapshot.watchers, watcherSummary, (row) => {
      const state = watcherState(row, now);
      const tone = state === "Deadline reached" ? "warning" : "accent";
      const remaining = state === "Deadline reached" ? "" : ` · ${timer(row.deadlineAt - now)} left`;
      return `   ${t.fg(tone, row.kind === "poll" && state === "Polling" ? spinner(now) : "◷")} ${t.bold(row.label)}${t.fg("muted", ` · ${state}${remaining}`)}`;
    });
    return lines;
  }

  handleMouse(event: TuiMouseEvent) {
    if (!primaryClick(event)) return;
    const hit = this.hitRows.get(event.y);
    if (!hit || event.x < 0 || event.x >= hit.width) return;
    const { section, id, header } = hit.target;
    if (header) {
      if (!this.collapsed.delete(section)) this.collapsed.add(section);
      return { handled: true as const, render: true as const };
    }
    this.options.open(section, id);
    return { handled: true as const };
  }

  invalidate() { this.hitRows.clear(); }
}

type MatchKey = (data: string, key: "tui.select.up" | "tui.select.down" | "tui.select.cancel" | "tui.select.pageUp" | "tui.select.pageDown") => boolean;

export class WatcherFleet {
  private selected?: string;
  private index = 0;
  private pageSize = 1;
  private hitRows = new Map<number, string>();
  private previewX = 0;
  private metadataRow = -1;
  private showMetadata = false;
  private previewFocused = false;
  private hasFocus?: boolean;
  private markdown = new Markdown("", 0, 0, getMarkdownTheme());
  private scroll = new ScrollView(this.markdown, { follow: "none", overscroll: "contain" });
  private displayed?: string;

  private readonly options: {
    theme: Theme;
    getWatchers: () => WatcherRow[];
    getRows: () => number;
    matches: MatchKey;
    requestRender: () => void;
    close: () => void;
    covered?: () => boolean;
    initialId?: string;
    clock?: () => number;
  };

  constructor(options: WatcherFleet["options"]) {
    this.options = options;
    this.selected = options.initialId;
  }

  get focused() { return this.hasFocus === true; }
  set focused(value: boolean) {
    this.hasFocus = value;
    this.options.requestRender();
  }

  private position(rows: WatcherRow[]): number {
    const selected = rows.findIndex(row => row.id === this.selected);
    return selected >= 0 ? selected : Math.max(0, Math.min(this.index, rows.length - 1));
  }

  private move(delta: number) {
    const rows = this.options.getWatchers();
    this.index = Math.min(Math.max(0, this.position(rows) + delta), Math.max(0, rows.length - 1));
    this.selected = rows[this.index]?.id;
    this.options.requestRender();
  }

  private toggleMetadata() {
    this.showMetadata = !this.showMetadata;
    this.options.requestRender();
  }

  handleInput(data: string) {
    if (isKeyRelease(data)) return;
    const { matches, close, requestRender } = this.options;
    if (matches(data, "tui.select.cancel")) close();
    else if (data === "m") this.toggleMetadata();
    else if (matchesKey(data, "tab")) {
      this.previewFocused = !this.previewFocused;
      requestRender();
    } else {
      const page = this.previewFocused ? this.scroll.viewportHeight || 1 : this.pageSize;
      const delta = matches(data, "tui.select.up") ? -1 : matches(data, "tui.select.down") ? 1
        : matches(data, "tui.select.pageUp") ? -page : matches(data, "tui.select.pageDown") ? page : 0;
      if (delta) {
        if (this.previewFocused) this.scroll.scrollBy(delta);
        else this.move(delta);
      }
    }
  }

  handleMouse(event: TuiMouseEvent) {
    const inPreview = event.x >= this.previewX && (this.previewX > 1 || event.y >= this.metadataRow);
    if (event.type === "wheel" && event.wheelDelta) {
      if (inPreview) this.scroll.scrollBy(event.wheelDelta);
      else this.move(Math.sign(event.wheelDelta));
      return { handled: true as const };
    }
    if (!primaryClick(event)) return;
    if (inPreview && event.y === this.metadataRow) {
      this.toggleMetadata();
      return { handled: true as const, render: true as const };
    }
    const id = this.hitRows.get(event.y);
    if (inPreview || !id) return;
    this.selected = id;
    this.previewFocused = false;
    return { handled: true as const, render: true as const };
  }

  render(width: number): string[] {
    this.hitRows.clear();
    this.metadataRow = -1;
    if (this.hasFocus === false && this.options.covered?.()) return [];
    const t = this.options.theme;
    const rows = this.options.getWatchers();
    const height = Math.min(this.options.getRows() - 2, Math.floor(this.options.getRows() * 0.85));
    if (width < 24 || height < 9) return [truncateToWidth("Watcher Fleet · Esc closes", width)];
    const inner = width - 2;
    const fit = (line: string, columns: number) => {
      const text = truncateToWidth(line, columns, "…");
      return text + " ".repeat(columns - visibleWidth(text));
    };
    const border = (value: string) => t.fg("borderMuted", value);
    const frame = (line: string) => border("│") + fit(line, inner) + border("│");
    const lines = [border(`╭${"─".repeat(inner)}╮`), frame(` ${t.bold("Watcher Fleet")} ${t.fg("muted", `· ${rows.length} active`)}`)];
    this.index = this.position(rows);
    const selected = rows[this.index];
    this.selected = selected?.id;
    if (!selected) {
      lines.push(frame(t.fg("muted", " No armed watches or active polls in this session.")));
    } else {
      const wide = width >= 68;
      const rosterWidth = wide ? Math.min(36, Math.floor(inner * 0.38)) : inner;
      const previewWidth = wide ? inner - rosterWidth - 1 : inner;
      this.previewX = wide ? rosterWidth + 2 : 1;
      lines.push(border("├" + "─".repeat(rosterWidth) + (wide ? `┬${"─".repeat(previewWidth)}` : "") + "┤"));
      const now = (this.options.clock ?? Date.now)();
      const bodyHeight = height - 6;
      this.pageSize = wide ? Math.max(1, Math.floor(bodyHeight / 2)) : Math.max(1, Math.min(2, Math.floor((bodyHeight - 1) / 3)));
      const start = Math.max(0, Math.min(this.index - Math.floor(this.pageSize / 2), rows.length - this.pageSize));
      const roster: string[] = [];
      for (const item of rows.slice(start, start + this.pageSize)) {
        const active = item.id === selected.id;
        const row = 3 + roster.length;
        this.hitRows.set(row, item.id);
        roster.push(`${active ? " › " : "   "}${t.fg(active ? "accent" : "text", t.bold(item.label))}`);
        if (wide || bodyHeight >= 6) {
          this.hitRows.set(row + 1, item.id);
          const kind = item.kind === "watch" ? "Watch" : "Poll";
          roster.push(t.fg("muted", `   ${kind} · ${watcherState(item, now)}${item.activity ? ` · ${item.activity}` : ""}`));
        }
      }
      if (!wide) for (const line of roster) lines.push(frame(line));
      this.metadataRow = lines.length;
      const span = selected.deadlineAt - selected.startedAt;
      const elapsed = Math.max(0, now - selected.startedAt);
      const used = Math.round(10 * Math.min(1, elapsed / Math.max(1, span)));
      const kind = selected.kind === "watch" ? "Watch" : "Poll";
      const remaining = timer(selected.deadlineAt - now);
      const pinned = [t.fg("accent", ` ${this.showMetadata ? "▾" : "▸"} ${kind} · ${watcherState(selected, now)} · ${remaining} left`)];
      const available = Math.max(1, bodyHeight - (wide ? 0 : roster.length));
      if (this.showMetadata) {
        const details = [
          ` ${timer(elapsed)} elapsed · ${timer(span)} total`,
          ` Wait window ${"━".repeat(used)}${"─".repeat(10 - used)}`,
          selected.target ? ` ${selected.target}` : ` Waiting for ${selected.label.toLowerCase()}`,
        ];
        pinned.push(...details.slice(0, Math.max(Number(available >= 2), available - 2)).map(line => t.fg("muted", line)));
      }
      this.markdown.setText(selected.preview?.join("\n") || (selected.kind === "watch"
        ? "*No new activity from the watched run.*" : "*Waiting for the first activity update.*"));
      const content = this.scroll.render(Math.max(1, previewWidth - 2));
      this.scroll.updateLayout(content.length, Math.max(0, available - pinned.length), this.options.requestRender);
      if (this.displayed !== selected.id) {
        this.displayed = selected.id;
        this.scroll.scrollTo(0);
      }
      const output = [...pinned, ...content.slice(this.scroll.scrollTop, this.scroll.scrollTop + this.scroll.viewportHeight).map(line => ` ${line}`)];
      if (wide) {
        for (let i = 0; i < bodyHeight; i++) lines.push(border("│") + fit(roster[i] ?? "", rosterWidth) + border("│") + fit(output[i] ?? "", previewWidth) + border("│"));
      } else for (const line of output) lines.push(frame(line));
    }
    lines.push(border(`├${"─".repeat(inner)}┤`), frame(t.fg("dim", ` ↑↓ ${this.previewFocused ? "scroll" : "select"} · Tab pane · m metadata · Esc close`)), border(`╰${"─".repeat(inner)}╯`));
    return lines;
  }

  invalidate() { this.hitRows.clear(); this.metadataRow = -1; this.scroll.invalidate(); }
}

export function createLiveWorkPanel(pi: Pick<ExtensionAPI, "events">) {
  let sessionId: string | undefined;
  let snapshot: Snapshot | undefined;
  let repaint: (() => void) | undefined;
  let opening: Promise<void> | undefined;
  let animation: ReturnType<typeof setInterval> | undefined;
  const stopAnimation = () => {
    if (animation) clearInterval(animation);
    animation = undefined;
  };
  const openWatchers = async (ctx: ExtensionContext, id?: string) => {
    if (ctx.mode !== "tui" || opening) return;
    opening = ctx.ui.custom<void>((tui, theme, keybindings, done) => {
      const focused = () => (tui as typeof tui & { getFocusedComponent?(): unknown }).getFocusedComponent?.();
      const openedOver = focused();
      return new WatcherFleet({
        theme,
        getWatchers: () => snapshot?.watchers ?? [],
        getRows: () => tui.terminal.rows,
        matches: (input, key) => keybindings.matches(input, key),
        requestRender: () => tui.requestRender(),
        close: () => done(),
        covered: () => focused() !== openedOver,
        initialId: id,
      });
    }, { overlay: true, overlayOptions: { width: 96, maxHeight: "85%", margin: 1 } });
    try { await opening; }
    finally { opening = undefined; }
  };
  pi.events.on(EVENTS.liveWorkSnapshot, (incoming) => {
    const next = incoming as Snapshot;
    if (!repaint || next.sessionId !== sessionId) return;
    const changed = Boolean(snapshot?.agents.length || snapshot?.watchers.length || next.agents.length || next.watchers.length);
    snapshot = next;
    next.handled = true;
    const animated = next.agents.some(agent => agent.phase === "running") || next.watchers.some(watcher => watcher.kind === "poll");
    if (animated && !animation) {
      animation = setInterval(() => repaint?.(), 120);
      animation.unref?.();
    } else if (!animated) stopAnimation();
    if (changed) repaint();
  });
  pi.events.on(EVENTS.openWatcherFleet, (event) => {
    const request = event as { ctx: ExtensionContext; result?: Promise<void> };
    request.result = openWatchers(request.ctx);
  });
  const start = (ctx: ExtensionContext) => {
    if (ctx.mode !== "tui") return;
    sessionId = ctx.sessionManager.getSessionId();
    snapshot = undefined;
    ctx.ui.setWidget(WIDGET, (tui, theme) => {
      const requestRender = () => tui.requestRender();
      repaint = requestRender;
      const panel = new LiveWorkPanel({
        theme,
        getSnapshot: () => snapshot,
        getRows: () => tui.terminal.rows,
        open(section, id) {
          const active = snapshot;
          queueMicrotask(() => {
            if (!active || active.sessionId !== sessionId) return;
            const action = section === "watchers" ? openWatchers(ctx, id) : active.openAgent(id);
            void action.catch(error => ctx.ui.notify(error instanceof Error ? error.message : String(error), "error"));
          });
        },
      });
      return {
        render: width => panel.render(width),
        handleMouse: event => panel.handleMouse(event),
        invalidate: () => panel.invalidate(),
        dispose() {
          if (repaint !== requestRender) return;
          stopAnimation();
          repaint = undefined;
        },
      };
    }, { placement: "aboveEditor" });
  };
  const stop = () => {
    stopAnimation();
    snapshot = undefined;
    sessionId = undefined;
    repaint = undefined;
  };
  return { start, stop };
}
