import { runBtw } from "./btw.ts";
import { readPreferredSubagentRole, savePreferredSubagentRole } from "../lib/config/appearance.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import {
  IDLE_ONLY_PALETTE_ACTIONS,
  PALETTE_ITEMS,
  SPLIT_SESSION_ACTIONS,
  type PaletteItem,
  type SplitSessionAction,
} from "../lib/command-palette/catalog.ts";
import { filterPaletteItems } from "../lib/command-palette/fuzzy.ts";
import { selectFavoriteModel } from "../lib/command-palette/favorite-models.ts";
import { manageLsp } from "../lib/command-palette/lsp.ts";
import {
  executeSessionSplitOperation,
  navigateSessionTree,
  switchSessionOperation,
} from "../lib/sessions/operations.ts";
import {
  isSubagentRole,
  preferredRoleGuidance,
  SUBAGENT_ROLES,
  type SubagentRoleId,
} from "../lib/subagents/roles.ts";

export { readPreferredSubagentRole, savePreferredSubagentRole } from "../lib/config/appearance.ts";
export { isSubagentRole, preferredRoleGuidance, SUBAGENT_ROLES } from "../lib/subagents/roles.ts";
export type { SubagentRoleDefinition, SubagentRoleId } from "../lib/subagents/roles.ts";
export { IDLE_ONLY_PALETTE_ACTIONS, PALETTE_ITEMS, SPLIT_SESSION_ACTIONS } from "../lib/command-palette/catalog.ts";
export { filterPaletteItems, fuzzyScore } from "../lib/command-palette/fuzzy.ts";
export {
  activateFavoriteModel,
  FAVORITE_MODELS,
  favoriteModelLabel,
  resolveFavoriteModels,
} from "../lib/command-palette/favorite-models.ts";
export type { FavoriteModelChoice } from "../lib/command-palette/favorite-models.ts";
export { toggleLspServer } from "../lib/command-palette/lsp.ts";
export { preserveOriginalSession } from "../lib/sessions/preservation.ts";

const PALETTE_WIDTH = 72;
const MAX_VISIBLE = 10;
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
function visibleWidth(text: string): number {
  return [...text.replace(ANSI, "")].length;
}

function truncate(text: string, width: number): string {
  if (width <= 0) return "";
  if (visibleWidth(text) <= width) return text;
  return `${[...text].slice(0, Math.max(0, width - 1)).join("")}…`;
}

function pad(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

function wrapWords(text: string, width: number): string[] {
  if (width <= 0) return [""];
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (!line) line = word;
    else if (line.length + word.length + 1 <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

export class CommandPaletteComponent {
  private query = "";
  private filtered: PaletteItem[];
  private selected = 0;
  private readonly items: PaletteItem[];
  private readonly theme: any;
  private readonly keybindings: any;
  private readonly done: (item: PaletteItem | undefined) => void;
  private readonly title: string;

  constructor(
    items: PaletteItem[],
    theme: any,
    keybindings: any,
    done: (item: PaletteItem | undefined) => void,
    title = "Command palette",
  ) {
    this.items = items;
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
    this.title = title;
    this.filtered = items;
  }

  private refresh(): void {
    this.filtered = filterPaletteItems(this.query, this.items);
    this.selected = Math.min(
      this.selected,
      Math.max(0, this.filtered.length - 1),
    );
  }

  handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.cancel")) {
      this.done(undefined);
      return;
    }
    if (this.keybindings.matches(data, "tui.select.confirm")) {
      this.done(this.filtered[this.selected]);
      return;
    }
    if (this.keybindings.matches(data, "tui.select.up")) {
      if (this.filtered.length > 0) {
        this.selected =
          this.selected === 0 ? this.filtered.length - 1 : this.selected - 1;
      }
      return;
    }
    if (this.keybindings.matches(data, "tui.select.down")) {
      if (this.filtered.length > 0) {
        this.selected = (this.selected + 1) % this.filtered.length;
      }
      return;
    }
    if (this.keybindings.matches(data, "tui.editor.deleteCharBackward")) {
      this.query = [...this.query].slice(0, -1).join("");
      this.selected = 0;
      this.refresh();
      return;
    }
    if (this.keybindings.matches(data, "tui.editor.deleteToLineStart")) {
      this.query = "";
      this.selected = 0;
      this.refresh();
      return;
    }
    if (
      ![...data].some(
        (character) =>
          character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    ) {
      this.query += data;
      this.selected = 0;
      this.refresh();
    }
  }

  render(availableWidth: number): string[] {
    const width = Math.max(38, Math.min(PALETTE_WIDTH, availableWidth));
    const inner = width - 2;
    const border = (text: string) => this.theme.fg("borderAccent", text);
    const row = (content: string) =>
      `${border("│")}${pad(content, inner)}${border("│")}`;
    const lines = [
      border(`╭${"─".repeat(inner)}╮`),
      row(` ${this.theme.bold(this.theme.fg("accent", this.title))}`),
      row(""),
    ];

    const queryText = this.query || "Type to search commands";
    const queryColor = this.query ? "text" : "dim";
    lines.push(
      row(
        ` ${this.theme.fg("accent", "> ")}${this.theme.fg(queryColor, truncate(queryText, inner - 5))}${this.theme.inverse(" ")}`,
      ),
    );
    lines.push(
      row(
        ` ${this.theme.fg("borderMuted", "─".repeat(Math.max(0, inner - 2)))}`,
      ),
    );

    if (this.filtered.length === 0) {
      lines.push(row(` ${this.theme.fg("warning", "No matching commands")}`));
    } else {
      const start = Math.max(
        0,
        Math.min(
          this.selected - Math.floor(MAX_VISIBLE / 2),
          this.filtered.length - MAX_VISIBLE,
        ),
      );
      const end = Math.min(this.filtered.length, start + MAX_VISIBLE);
      for (let index = start; index < end; index += 1) {
        const item = this.filtered[index];
        const category = `[${item.category}]`;
        const labelWidth = Math.max(
          12,
          Math.min(40, inner - visibleWidth(category) - 8),
        );
        const descriptionWidth = Math.max(
          0,
          inner - labelWidth - visibleWidth(category) - 7,
        );
        const plain = ` ${index === this.selected ? "›" : " "} ${pad(truncate(item.label, labelWidth), labelWidth)}  ${pad(category, visibleWidth(category))}  ${truncate(item.description, descriptionWidth)}`;
        if (index === this.selected) {
          lines.push(
            row(
              this.theme.style(pad(plain, inner), {
                fg: "text",
                bg: "selectedBg",
              }),
            ),
          );
        } else {
          const content = `   ${pad(this.theme.fg(item.colorToken ?? "text", truncate(item.label, labelWidth)), labelWidth)}  ${this.theme.fg("accent", category)}  ${this.theme.fg("muted", truncate(item.description, descriptionWidth))}`;
          lines.push(row(content));
        }
      }
    }

    lines.push(row(""));
    lines.push(
      row(
        ` ${this.theme.fg("dim", "↑↓ navigate  enter select  esc close  ctrl+u clear")}`,
      ),
    );
    lines.push(border(`╰${"─".repeat(inner)}╯`));
    return lines;
  }

  invalidate(): void {}
}

export class SubagentExplanationComponent {
  private readonly theme: any;
  private readonly keybindings: any;
  private readonly done: () => void;

  constructor(theme: any, keybindings: any, done: () => void) {
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
  }

  handleInput(data: string): void {
    if (data === "q" || this.keybindings.matches(data, "tui.select.cancel"))
      this.done();
  }

  render(availableWidth: number): string[] {
    const width = Math.max(42, Math.min(88, availableWidth));
    const inner = width - 2;
    const border = (text: string) => this.theme.fg("borderAccent", text);
    const row = (content: string) =>
      `${border("│")}${pad(content, inner)}${border("│")}`;
    const lines = [
      border(`╭${"─".repeat(inner)}╮`),
      row(` ${this.theme.bold(this.theme.fg("accent", "Subagent roles"))}`),
    ];
    for (const text of wrapWords(
      "The selected role is a preference; Pi may choose a better specialist for the task.",
      inner - 2,
    )) {
      lines.push(row(` ${this.theme.fg("muted", text)}`));
    }
    lines.push(row(""));

    for (const role of SUBAGENT_ROLES) {
      lines.push(
        row(
          ` ${this.theme.fg(role.colorToken, "●")} ${this.theme.bold(this.theme.fg(role.colorToken, role.label))}`,
        ),
      );
      for (const text of wrapWords(role.description, inner - 4))
        lines.push(row(`   ${this.theme.fg("text", text)}`));
      for (const text of wrapWords(role.access, inner - 4))
        lines.push(row(`   ${this.theme.fg("dim", text)}`));
      lines.push(row(""));
    }

    lines.push(row(` ${this.theme.fg("dim", "q / esc close")}`));
    lines.push(border(`╰${"─".repeat(inner)}╯`));
    return lines;
  }

  invalidate(): void {}
}

export class SplitSessionPickerComponent {
  private selected = 0;
  private readonly theme: any;
  private readonly keybindings: any;
  private readonly done: (action: SplitSessionAction | undefined) => void;

  constructor(theme: any, keybindings: any, done: (action: SplitSessionAction | undefined) => void) {
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
  }

  handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.cancel")) {
      this.done(undefined);
      return;
    }
    if (this.keybindings.matches(data, "tui.select.confirm")) {
      this.done(SPLIT_SESSION_ACTIONS[this.selected]);
      return;
    }
    if (this.keybindings.matches(data, "tui.select.up")) {
      this.selected = this.selected === 0 ? SPLIT_SESSION_ACTIONS.length - 1 : this.selected - 1;
      return;
    }
    if (this.keybindings.matches(data, "tui.select.down")) {
      this.selected = (this.selected + 1) % SPLIT_SESSION_ACTIONS.length;
    }
  }

  render(availableWidth: number): string[] {
    const width = Math.max(54, Math.min(104, availableWidth));
    const inner = width - 2;
    const border = (text: string) => this.theme.fg("borderAccent", text);
    const row = (content: string) => `${border("│")}${pad(content, inner)}${border("│")}`;
    const lines = [
      border(`╭${"─".repeat(inner)}╮`),
      row(` ${this.theme.bold(this.theme.fg("accent", "Split session"))}`),
    ];
    for (const text of wrapWords(
      "Create a separate session and enter it now. The current session remains saved and resumable.",
      inner - 2,
    )) lines.push(row(` ${this.theme.fg("muted", text)}`));
    lines.push(row(""));

    for (const [index, action] of SPLIT_SESSION_ACTIONS.entries()) {
      const active = index === this.selected;
      const marker = active ? "›" : " ";
      const title = ` ${marker} ${action.label}  ${action.nativeCommandLabel}`;
      lines.push(row(active
        ? this.theme.style(pad(title, inner), { fg: "text", bg: "selectedBg" })
        : `   ${this.theme.bold(this.theme.fg(action.colorToken, action.label))}  ${this.theme.fg("dim", action.nativeCommandLabel)}`));
      for (const text of wrapWords(action.description, inner - 6))
        lines.push(row(`     ${this.theme.fg(active ? "text" : "muted", text)}`));
      for (const text of wrapWords(action.behavior, inner - 6))
        lines.push(row(`     ${this.theme.fg(active ? "accent" : "dim", text)}`));
      lines.push(row(""));
    }

    lines.push(row(` ${this.theme.fg("dim", "↑↓ choose  enter split  esc close")}`));
    lines.push(border(`╰${"─".repeat(inner)}╯`));
    return lines;
  }

  invalidate(): void {}
}

async function showPalette(
  ctx: any,
  items: PaletteItem[],
  title?: string,
): Promise<PaletteItem | undefined> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("The command palette requires interactive mode", "error");
    return undefined;
  }
  return ctx.ui.custom(
    (
      tui: any,
      theme: any,
      keybindings: any,
      done: (item: PaletteItem | undefined) => void,
    ) => {
      const component = new CommandPaletteComponent(
        items,
        theme,
        keybindings,
        done,
        title,
      );
      return {
        render(width: number) {
          return component.render(width);
        },
        handleInput(data: string) {
          component.handleInput(data);
          tui.requestRender();
        },
        invalidate() {
          component.invalidate();
        },
      };
    },
    { overlay: true },
  );
}

async function showSubagentExplanation(ctx: any): Promise<void> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("Subagent explanations require interactive mode", "error");
    return;
  }
  await ctx.ui.custom(
    (tui: any, theme: any, keybindings: any, done: () => void) => {
      const component = new SubagentExplanationComponent(
        theme,
        keybindings,
        done,
      );
      return {
        render(width: number) {
          return component.render(width);
        },
        handleInput(data: string) {
          component.handleInput(data);
          tui.requestRender();
        },
        invalidate() {},
      };
    },
    { overlay: true },
  );
}

async function selectSessionSplit(ctx: any): Promise<SplitSessionAction | undefined> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("Session splitting requires interactive mode", "error");
    return undefined;
  }
  return ctx.ui.custom(
    (tui: any, theme: any, keybindings: any, done: (action: SplitSessionAction | undefined) => void) => {
      const component = new SplitSessionPickerComponent(theme, keybindings, done);
      return {
        render(width: number) { return component.render(width); },
        handleInput(data: string) {
          component.handleInput(data);
          tui.requestRender();
        },
        invalidate() {},
      };
    },
    { overlay: true },
  );
}

export async function switchSession(ctx: any, providedSessions?: any[]): Promise<void> {
  await switchSessionOperation(ctx, showPalette, providedSessions);
}

async function selectSubagentRole(
  ctx: any,
): Promise<SubagentRoleId | undefined> {
  const current = await readPreferredSubagentRole();
  const items = SUBAGENT_ROLES.map((role) => ({
    id: role.id,
    label: role.label,
    description:
      role.id === current
        ? "Selected · preferred for matching delegation"
        : role.description,
    category: role.id === current ? "CURRENT" : "AGENT",
    colorToken: role.colorToken,
  }));
  const selected = await showPalette(ctx, items, "Preferred subagent");
  return selected && isSubagentRole(selected.id) ? selected.id : undefined;
}

function dispatchCommand(pi: any, command: string): void {
  pi.sendUserMessage(command, { expandPromptTemplates: true });
}

export async function executeSessionSplit(
  pi: any,
  ctx: any,
  action: SplitSessionAction,
): Promise<void> {
  await executeSessionSplitOperation(pi, ctx, action, showPalette);
}

async function runPalette(
  pi: any,
  ctx: any,
  setPreferredRole: (role: SubagentRoleId) => Promise<void>,
): Promise<void> {
  const selected = await showPalette(ctx, PALETTE_ITEMS);
  if (!selected) return;

  if (ctx.isIdle?.() === false && IDLE_ONLY_PALETTE_ACTIONS.has(selected.id)) {
    ctx.ui.notify(`${selected.label} is available when Pi is idle`, "warning");
    return;
  }

  switch (selected.id) {
    case "conversation.btw":
      await runBtw(pi, "", ctx);
      break;
    case "mode.plan":
      pi.events?.emit?.(EVENTS.planToggle, { ctx });
      break;
    case "security.auto-approve":
      pi.events?.emit?.(EVENTS.autoApproveToggle, { ctx });
      break;
    case "subagent.select": {
      const role = await selectSubagentRole(ctx);
      if (role) {
        await setPreferredRole(role);
        ctx.ui.notify(`Preferred subagent: ${role}`, "info");
      }
      break;
    }
    case "subagent.explain":
      await showSubagentExplanation(ctx);
      break;
    case "subagent.fleet":
      dispatchCommand(pi, "/subagents-fleet");
      break;
    case "model.favorites":
      await selectFavoriteModel(pi, ctx, showPalette);
      break;
    case "session.switch":
      if (typeof ctx.switchSession === "function") await switchSession(ctx);
      else ctx.ui.notify("switchSession is unavailable from this Pi UI context", "error");
      break;
    case "session.rename": {
      const name = await ctx.ui.input(
        "Rename session",
        pi.getSessionName() || "Session name",
      );
      if (name?.trim()) pi.setSessionName(name.trim());
      break;
    }
    case "session.split": {
      const action = await selectSessionSplit(ctx);
      if (!action) break;
      await executeSessionSplit(pi, ctx, action);
      break;
    }
    case "session.tree":
      await navigateSessionTree(ctx, showPalette);
      break;
    case "session.compact":
      if (!ctx.isIdle()) {
        ctx.ui.notify(
          "Wait for the current response before compacting",
          "warning",
        );
        break;
      }
      ctx.compact({
        onComplete: () => ctx.ui.notify("Context compacted", "info"),
        onError: (error: Error) =>
          ctx.ui.notify(`Compaction failed: ${error.message}`, "error"),
      });
      break;
    case "mcp.manage":
      dispatchCommand(pi, "/mcp");
      break;
    case "lsp.manage":
      await manageLsp(ctx, showPalette);
      break;
    case "runtime.reload":
      if (typeof ctx.reload === "function") await ctx.reload();
      else ctx.ui.notify("reload is unavailable from this Pi UI context", "error");
      break;
    case "app.quit":
      ctx.shutdown();
      break;
  }
}

export default function commandPalette(pi: any): void {
  let preferredRole: SubagentRoleId = "delegate";

  const setPreferredRole = async (role: SubagentRoleId) => {
    preferredRole = role;
    await savePreferredSubagentRole(role);
    pi.events?.emit?.(EVENTS.subagentRole, { role });
  };

  pi.registerCommand("palette", {
    description: "Open the fuzzy command palette",
    handler: async (_args: string, ctx: any) =>
      runPalette(pi, ctx, setPreferredRole),
  });

  pi.on?.("session_start", async (_event: any, ctx: any) => {
    preferredRole = await readPreferredSubagentRole();
    pi.events?.emit?.(EVENTS.subagentRole, { role: preferredRole, ctx });
  });

  pi.on?.("before_agent_start", async (event: any) => {
    if (event.systemPromptOptions?.sections) {
      event.systemPromptOptions.sections.preferred_subagent_role =
        preferredRoleGuidance(preferredRole);
      return;
    }
    return {
      systemPrompt: `${event.systemPrompt}\n\n${preferredRoleGuidance(preferredRole)}`,
    };
  });

  pi.registerShortcut("ctrl+p", {
    description: "Open command palette",
    handler: () => dispatchCommand(pi, "/palette"),
  });
}
