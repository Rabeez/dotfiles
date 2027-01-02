import type { CustomEditor } from "@earendil-works/pi-coding-agent";
import { visibleWidth, wrapTextWithAnsi, type Component, type OverlayOptions, type TUI } from "@earendil-works/pi-tui";
import { UI_COLORS, UI_BACKGROUNDS } from "../lib/visual-polish/colors.ts";
import { runBtw } from "./btw.ts";
import { readAppearanceSync, readPreferredSubagentRole, savePreferredSubagentRole } from "../lib/config/appearance.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import { confirmAndSettle, confirmIfBusy } from "../lib/command-palette/busy.ts";
import {
  paletteItemsForReasoningMode,
  SPLIT_SESSION_ACTIONS,
  type PaletteItem,
  type SplitSessionAction,
} from "../lib/command-palette/catalog.ts";
import { filterPaletteItems } from "../lib/command-palette/fuzzy.ts";
import { bindingText, formatShortcut, PALETTE_SHORTCUT } from "../lib/keybinding-display.ts";
import { selectFavoriteModel } from "../lib/command-palette/favorite-models.ts";
import { manageLsp } from "../lib/command-palette/lsp.ts";
import { showSkills } from "../lib/command-palette/skills.ts";
import { MAX_VISIBLE, PICKER_CHROME_ROWS, pad, paletteLayout, pickerLimit, pickerPanel, truncate } from "../lib/command-palette/picker.ts";
import {
  copySessionId,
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
export { PALETTE_ITEMS, SPLIT_SESSION_ACTIONS } from "../lib/command-palette/catalog.ts";
export { filterPaletteItems, fuzzyScore } from "../lib/command-palette/fuzzy.ts";
export { paletteLayout } from "../lib/command-palette/picker.ts";
export {
  activateFavoriteModel,
  FAVORITE_MODELS,
  favoriteModelLabel,
  resolveFavoriteModels,
} from "../lib/command-palette/favorite-models.ts";
export type { FavoriteModelChoice } from "../lib/command-palette/favorite-models.ts";
export { toggleLspServer } from "../lib/command-palette/lsp.ts";
export { preserveOriginalSession } from "../lib/sessions/preservation.ts";

// Pi's interactive renderer exposes focus, but the extension-facing TUI type does not.
type PaletteTui = TUI & { getFocusedComponent?(): Component | null };

const CATEGORY_COLORS = new Map([
  ["CHAT", "mdLink"], ["MODE", "bashMode"], ["VIEW", "thinkingMedium"],
  ["AGENTS", "thinkingXhigh"], ["MODEL", "accent"], ["SESSION", "success"],
  ["TOOLS", "warning"], ["SYSTEM", "error"],
  ["CURRENT", "thinkingMedium"], ["MISSING", "error"], ["AGENT", "thinkingXhigh"],
  ["ON", "success"], ["OFF", "dim"], ["MESSAGE", "mdLink"],
]);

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
  private readonly sessionPicker: boolean;
  private readonly shortcuts: Map<string, string>;
  private readonly maxShortcutWidth: number;
  private readonly maxCategoryWidth: number;
  private sessionRowsCache?: { width: number; budget: number; selected: number; items: PaletteItem[]; entries: { index: number; lines: string[] }[] };

  constructor(
    items: PaletteItem[],
    theme: any,
    keybindings: any,
    done: (item: PaletteItem | undefined) => void,
    title = "Command palette",
    sessionPicker = false,
  ) {
    this.items = items;
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
    this.title = title;
    this.sessionPicker = sessionPicker;
    this.shortcuts = new Map(items.map((item) => [item.id, item.shortcut
      ? formatShortcut(item.shortcut)
      : item.keybinding && keybindings.getKeys ? bindingText(keybindings, item.keybinding) : ""]));
    this.maxShortcutWidth = Math.min(24, Math.max(0, ...[...this.shortcuts.values()].map(visibleWidth)));
    this.maxCategoryWidth = Math.max(0, ...items.map((item) => visibleWidth(item.category)));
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

  private visibleRange(limit: number) {
    const start = Math.max(0, Math.min(this.selected - Math.floor(limit / 2), this.filtered.length - limit));
    return { start, end: Math.min(this.filtered.length, start + limit) };
  }

  private sessionRows(width: number, budget: number) {
    const cached = this.sessionRowsCache;
    if (cached?.width === width && cached.budget === budget && cached.selected === this.selected && cached.items === this.filtered) return cached.entries;
    const entries: { index: number; lines: string[] }[] = [];
    if (!this.filtered.length || budget < 1) return entries;
    const labelWidth = Math.max(1, width - 6);
    const wrap = (index: number) => wrapTextWithAnsi(this.filtered[index].label, labelWidth);
    const selected = wrap(this.selected);
    const lines = selected.length > budget
      ? [...selected.slice(0, budget - 1), truncate(`${selected[budget - 1]}…`, labelWidth)]
      : selected;
    entries.push({ index: this.selected, lines });
    let remaining = budget - lines.length;
    let before = this.selected - 1;
    let after = this.selected + 1;
    while (remaining > 0 && entries.length < MAX_VISIBLE && (before >= 0 || after < this.filtered.length)) {
      // Keep entries contiguous and favor the side with fewer visible entries.
      const previous = before >= 0 && (after >= this.filtered.length || this.selected - before < after - this.selected);
      const index = previous ? before : after;
      const wrapped = wrap(index);
      if (wrapped.length > remaining) {
        if (previous) before = -1;
        else after = this.filtered.length;
        continue;
      }
      remaining -= wrapped.length;
      if (previous) { entries.unshift({ index, lines: wrapped }); before--; }
      else { entries.push({ index, lines: wrapped }); after++; }
    }
    this.sessionRowsCache = { width, budget, selected: this.selected, items: this.filtered, entries };
    return entries;
  }

  selectedRow(limit: number, width = 54): number {
    if (!this.sessionPicker) return 5 + this.selected - this.visibleRange(limit).start;
    let row = 5;
    for (const entry of this.sessionRows(width, limit)) {
      if (entry.index === this.selected) break;
      row += entry.lines.length;
    }
    return row;
  }

  renderPreview(width: number, maxRows = Infinity): string[] {
    const item = this.filtered[this.selected];
    if (!item?.description || width < 8 || maxRows < 3) return [];
    const { inner, top, bottom, row } = pickerPanel(width, this.theme, UI_COLORS.secondary);
    const inset = !this.sessionPicker && maxRows >= 5 ? [row("")] : [];
    const space = maxRows - 2 - inset.length * 2;
    const wrapped = this.sessionPicker
      ? [...wrapTextWithAnsi(item.label, inner - 4), ...wrapTextWithAnsi(item.description, inner - 4)]
      : wrapTextWithAnsi(item.description, inner - 4);
    const body = wrapped.length > space ? [...wrapped.slice(0, space - 1), "…"] : wrapped;
    return [top, ...inset,
      ...body.map((line) => row(`  ${this.theme.fg(UI_COLORS.text, line)}`)),
      ...inset, bottom];
  }

  render(width: number, limit = MAX_VISIBLE, inlinePreviewRows = 0): string[] {
    if (width < 6) return [];
    const { inner, top, bottom, row } = pickerPanel(width, this.theme, UI_COLORS.primary);
    const queryText = this.query || (this.sessionPicker ? "Type to search sessions" : "Type to search commands");
    const queryColor = this.query ? UI_COLORS.text : UI_COLORS.subtle;
    const lines = [top,
      row(` ${this.theme.bold(this.theme.fg(UI_COLORS.primary, truncate(this.title, inner - 2)))}`),
      row(""),
      row(` ${this.theme.fg(UI_COLORS.primary, "> ")}${this.theme.fg(queryColor, truncate(queryText, inner - 5))}${this.theme.inverse(" ")}`),
      row(` ${this.theme.fg(UI_COLORS.border, "─".repeat(Math.max(0, inner - 2)))}`),
    ];

    if (this.filtered.length === 0) {
      lines.push(row(` ${this.theme.fg(UI_COLORS.warning, this.sessionPicker ? "No matching sessions" : "No matching commands")}`));
    } else if (this.sessionPicker) {
      for (const entry of this.sessionRows(width, limit)) {
        const active = entry.index === this.selected;
        for (const [lineIndex, line] of entry.lines.entries()) {
          const marker = active && lineIndex === 0 ? this.theme.fg(UI_COLORS.primary, "›") : " ";
          const content = ` ${marker} ${this.theme.fg(active ? UI_COLORS.text : UI_COLORS.secondary, line)}`;
          lines.push(row(active ? (this.theme.bg?.(UI_BACKGROUNDS.selection, pad(content, inner)) ??
            this.theme.style(pad(content, inner), { bg: UI_BACKGROUNDS.selection })) : content));
        }
      }
    } else {
      const { start, end } = this.visibleRange(limit);
      // Compute widths from the entire picker, not the filtered results or selected row.
      const available = Math.max(0, inner - 4);
      const categoryWidth = Math.min(this.maxCategoryWidth, Math.max(0, Math.floor((available - 2) / 3)));
      const afterCategory = available - (categoryWidth ? categoryWidth + 2 : 0);
      const shortcutWidth = Math.min(this.maxShortcutWidth, Math.max(0, Math.floor((afterCategory - 2) / 2)));
      const labelWidth = afterCategory - (shortcutWidth ? shortcutWidth + 2 : 0);
      for (let index = start; index < end; index += 1) {
        const item = this.filtered[index];
        const active = index === this.selected;
        const marker = active ? this.theme.fg(UI_COLORS.primary, "›") : " ";
        const name = this.theme.fg(active ? UI_COLORS.text : (item.colorToken ?? UI_COLORS.secondary), pad(truncate(item.label, labelWidth), labelWidth));
        const category = categoryWidth ? `  ${this.theme.fg(CATEGORY_COLORS.get(item.category) ?? UI_COLORS.muted, pad(truncate(item.category, categoryWidth), categoryWidth))}` : "";
        const keys = shortcutWidth ? `  ${this.theme.fg(UI_COLORS.subtle, pad(truncate(this.shortcuts.get(item.id) ?? "", shortcutWidth), shortcutWidth))}` : "";
        const content = ` ${marker} ${name}${category}${keys} `;
        lines.push(row(active ? (this.theme.bg?.(UI_BACKGROUNDS.selection, content) ??
          this.theme.style(content, { bg: UI_BACKGROUNDS.selection })) : content));
      }
    }

    lines.push(row(""), row(` ${this.theme.fg(UI_COLORS.subtle, truncate("↑↓ move · enter select · esc close", inner - 2))}`), bottom);
    const preview = this.renderPreview(width, inlinePreviewRows);
    if (preview.length > 0) lines.push(...preview);
    return lines;
  }

  invalidate(): void {}
}

export class SubagentExplanationComponent {
  private readonly theme: any;
  private readonly keybindings: any;
  private readonly done: () => void;
  private readonly getHeight: () => number;
  private offset = 0;
  private maxOffset = 0;
  private pageSize = 12;

  constructor(theme: any, keybindings: any, done: () => void, getHeight: () => number = () => Infinity) {
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
    this.getHeight = getHeight;
  }

  handleInput(data: string): void {
    if (data === "q" || this.keybindings.matches(data, "tui.select.cancel"))
      this.done();
    else if (this.keybindings.matches(data, "tui.select.up")) this.scroll(-1);
    else if (this.keybindings.matches(data, "tui.select.down")) this.scroll(1);
    else if (this.keybindings.matches(data, "tui.select.pageUp")) this.scroll(-this.pageSize);
    else if (this.keybindings.matches(data, "tui.select.pageDown")) this.scroll(this.pageSize);
  }

  private scroll(delta: number): void { this.offset = Math.max(0, Math.min(this.maxOffset, this.offset + delta)); }

  handleMouse(event: any): { handled: true; render: true } | undefined {
    if (event.type !== "wheel" || !event.wheelDelta) return undefined;
    this.scroll(Math.trunc(event.wheelDelta));
    return { handled: true, render: true };
  }

  render(availableWidth: number): string[] {
    const width = Math.max(4, Math.min(88, availableWidth));
    const inner = width - 2;
    const border = (text: string) => this.theme.fg(UI_COLORS.primary, text);
    const row = (content: string) =>
      `${border("│")}${pad(truncate(content, inner), inner)}${border("│")}`;
    const lines = [
      border(`╭${"─".repeat(inner)}╮`),
      row(` ${this.theme.bold(this.theme.fg(UI_COLORS.primary, "Subagent roles"))}`),
    ];
    for (const text of wrapWords(
      "The selected role is a preference; Pi may choose a better specialist for the task.",
      Math.max(1, inner - 2),
    )) {
      lines.push(row(` ${this.theme.fg(UI_COLORS.muted, text)}`));
    }
    lines.push(row(""));

    for (const role of SUBAGENT_ROLES) {
      lines.push(
        row(
          ` ${this.theme.fg(role.colorToken, "●")} ${this.theme.bold(this.theme.fg(role.colorToken, role.label))}`,
        ),
      );
      for (const text of wrapWords(role.description, Math.max(1, inner - 4)))
        lines.push(row(`   ${this.theme.fg(UI_COLORS.text, text)}`));
      for (const text of wrapWords(role.modelGuidance, Math.max(1, inner - 4)))
        lines.push(row(`   ${this.theme.fg(UI_COLORS.muted, text)}`));
      for (const text of wrapWords(role.access, Math.max(1, inner - 4)))
        lines.push(row(`   ${this.theme.fg(UI_COLORS.subtle, text)}`));
      lines.push(row(""));
    }

    const requested = this.getHeight();
    const height = Number.isFinite(requested) ? Math.max(5, Math.floor(requested)) : lines.length + 2;
    const body = lines.slice(2);
    this.pageSize = Math.max(1, height - 4);
    this.maxOffset = Math.max(0, body.length - this.pageSize);
    this.scroll(0);
    const hint = this.maxOffset ? "↑↓ / PgUp/PgDn scroll · q/esc close" : "q / esc close";
    return [...lines.slice(0, 2), ...body.slice(this.offset, this.offset + this.pageSize),
      row(` ${this.theme.fg(UI_COLORS.subtle, hint)}`), border(`╰${"─".repeat(inner)}╯`)];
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
    const border = (text: string) => this.theme.fg(UI_COLORS.primary, text);
    const row = (content: string) => `${border("│")}${pad(content, inner)}${border("│")}`;
    const lines = [
      border(`╭${"─".repeat(inner)}╮`),
      row(` ${this.theme.bold(this.theme.fg(UI_COLORS.primary, "Split session"))}`),
    ];
    for (const text of wrapWords(
      "Create a separate session and enter it now. The current session remains saved and resumable.",
      inner - 2,
    )) lines.push(row(` ${this.theme.fg(UI_COLORS.muted, text)}`));
    lines.push(row(""));

    for (const [index, action] of SPLIT_SESSION_ACTIONS.entries()) {
      const active = index === this.selected;
      const marker = active ? "›" : " ";
      const title = ` ${marker} ${action.label}  ${action.nativeCommandLabel}`;
      lines.push(row(active
        ? this.theme.style(pad(title, inner), { fg: UI_COLORS.text, bg: "selectedBg" })
        : `   ${this.theme.bold(this.theme.fg(action.colorToken, action.label))}  ${this.theme.fg(UI_COLORS.subtle, action.nativeCommandLabel)}`));
      for (const text of wrapWords(action.description, inner - 6))
        lines.push(row(`     ${this.theme.fg(active ? "text" : "muted", text)}`));
      for (const text of wrapWords(action.behavior, inner - 6))
        lines.push(row(`     ${this.theme.fg(active ? "accent" : "dim", text)}`));
      lines.push(row(""));
    }

    lines.push(row(` ${this.theme.fg(UI_COLORS.subtle, "↑↓ choose  enter split  esc close")}`));
    lines.push(border(`╰${"─".repeat(inner)}╯`));
    return lines;
  }

  invalidate(): void {}
}

async function showPalette(
  ctx: any,
  items: PaletteItem[],
  title?: string,
  onOpen?: (tui: PaletteTui) => void,
  sessionPicker = false,
): Promise<PaletteItem | undefined> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("The command palette requires interactive mode", "error");
    return undefined;
  }
  const pickerOptions: OverlayOptions = {};
  return ctx.ui.custom(
    (
      tui: TUI,
      theme: any,
      keybindings: any,
      done: (item: PaletteItem | undefined) => void,
    ) => {
      onOpen?.(tui);
      const component = new CommandPaletteComponent(items, theme, keybindings, done, title, sessionPicker);
      const layoutFor = (cols: number, rows: number) => {
        const layout = paletteLayout(cols, sessionPicker, title === undefined && !sessionPicker);
        const inlineRows = layout.previewWidth === 0 && rows >= 16 ? Math.min(8, rows - PICKER_CHROME_ROWS - 4) : 0;
        const limit = sessionPicker ? Math.max(1, Math.min(MAX_VISIBLE * 2, rows - PICKER_CHROME_ROWS - inlineRows - 2)) : pickerLimit(rows, inlineRows);
        const height = sessionPicker
          ? component.render(layout.pickerWidth, limit, inlineRows).length
          : PICKER_CHROME_ROWS + Math.min(limit, items.length) + inlineRows;
        const top = Math.max(0, Math.floor((rows - height) / 2));
        return { ...layout, inlineRows, limit, top };
      };
      // Pi consults visibility before laying out each overlay. Update the
      // bounds there so resize keeps both panels centered as one group.
      pickerOptions.visible = (cols, rows) => {
        const layout = layoutFor(cols, rows);
        Object.assign(pickerOptions, { width: layout.pickerWidth, col: layout.pickerCol, row: layout.top, maxHeight: rows - layout.top });
        return true;
      };
      const previewOptions: OverlayOptions = {
        nonCapturing: true,
        visible: (cols, rows) => {
          const layout = layoutFor(cols, rows);
          if (!layout.previewWidth) return false;
          const maxHeight = Math.max(0, rows - 1);
          const height = component.renderPreview(layout.previewWidth, maxHeight).length;
          if (!height) return false;
          Object.assign(previewOptions, {
            width: layout.previewWidth,
            col: layout.previewCol,
            row: Math.max(0, Math.min(layout.top + component.selectedRow(layout.limit, layout.pickerWidth), maxHeight - height)),
            maxHeight,
          });
          return true;
        },
      };
      const preview = tui.showOverlay?.({
        render: (width) => component.renderPreview(width, Number(previewOptions.maxHeight)),
        invalidate() {},
      }, previewOptions);
      return {
        render(width: number) {
          const layout = tui.terminal && layoutFor(tui.terminal.columns, tui.terminal.rows);
          return component.render(width, layout?.limit, layout?.inlineRows);
        },
        handleInput(data: string) {
          component.handleInput(data);
          tui.requestRender();
        },
        invalidate() {
          component.invalidate();
        },
        dispose() {
          preview?.hide();
        },
      };
    },
    { overlay: true, overlayOptions: pickerOptions },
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
        () => Math.max(5, (tui.terminal?.rows ?? 32) - 4),
      );
      return {
        render(width: number) {
          return component.render(width);
        },
        handleInput(data: string) {
          component.handleInput(data);
          tui.requestRender();
        },
        handleMouse(event: any) { return component.handleMouse(event); },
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
  await switchSessionOperation(ctx, (context, items, title) => showPalette(context, items, title, undefined, true), providedSessions);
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
        ? `${role.description} This is your current preference.`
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
  ctx: any,
  action: SplitSessionAction,
): Promise<void> {
  await executeSessionSplitOperation(ctx, action, showPalette);
}

async function runPalette(
  pi: any,
  ctx: any,
  setPreferredRole: (role: SubagentRoleId) => Promise<void>,
): Promise<void> {
  let tui: PaletteTui | undefined;
  const selected = await showPalette(
    ctx,
    paletteItemsForReasoningMode(readAppearanceSync().reasoningDisplay),
    undefined,
    (paletteTui) => { tui = paletteTui; },
  );
  if (!selected) return;

  switch (selected.id) {
    case "editor.open": {
      // The overlay has closed and returned focus to the prompt editor. Use
      // Pi's native handler directly rather than injecting a shortcut or text.
      const editor = tui?.getFocusedComponent?.() as Partial<CustomEditor> | null | undefined;
      const open = editor?.actionHandlers?.get("app.editor.external");
      if (open) open();
      else ctx.ui.notify("Open Editor is unavailable from the current prompt editor", "warning");
      break;
    }
    case "conversation.btw":
      await runBtw(pi, "", ctx);
      break;
    case "mode.read-only":
      pi.events?.emit?.(EVENTS.readOnlyToggle, { ctx });
      break;
    case "appearance.reasoning":
      pi.events?.emit?.(EVENTS.reasoningDisplayToggle, { ctx });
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
    case "sidebar.toggle":
      pi.events?.emit?.(EVENTS.sidebarToggle, { ctx });
      break;
    case "usage.refresh": {
      let scheduled = false;
      pi.events?.emit?.(EVENTS.providerUsageRefresh, { acknowledge: () => { scheduled = true; } });
      if (scheduled) ctx.ui.notify("Refreshing provider usage…", "info");
      else ctx.ui.notify("Usage refresh is unavailable for the active provider", "warning");
      break;
    }
    case "skills.browse":
      await showSkills(pi, ctx);
      break;
    case "subagent.explain":
      await showSubagentExplanation(ctx);
      break;
    case "subagent.fleet":
      dispatchCommand(pi, "/subagents-fleet");
      break;
    case "watcher.fleet": {
      const request = { ctx, result: undefined as Promise<void> | undefined };
      pi.events?.emit?.(EVENTS.openWatcherFleet, request);
      if (request.result) await request.result;
      else ctx.ui.notify("Watcher fleet is unavailable in this session", "warning");
      break;
    }
    case "model.favorites":
      await selectFavoriteModel(pi, ctx, showPalette);
      break;
    case "model.choose":
    case "model.thinking": {
      const editor = tui?.getFocusedComponent?.() as Partial<CustomEditor> | null | undefined;
      if (selected.id === "model.choose") {
        const open = editor?.actionHandlers?.get("app.model.select");
        if (open) open();
        else ctx.ui.notify("Choose model is unavailable from the current prompt editor", "warning");
      } else if (editor?.onSubmit && editor.getText && editor.setText) {
        // Built-in slash commands are handled by the TUI, not sendUserMessage.
        // /thinking clears the input before opening its picker, so restore the draft.
        const draft = editor.getText();
        try {
          editor.onSubmit("/thinking");
        } finally {
          if (editor.getText() !== draft) editor.setText(draft);
        }
      } else {
        ctx.ui.notify("Model thinking mode is unavailable from the current prompt editor", "warning");
      }
      break;
    }
    case "session.new":
      await executeSessionSplit(ctx, SPLIT_SESSION_ACTIONS[0]);
      break;
    case "session.switch":
      if (typeof ctx.switchSession === "function") await switchSession(ctx);
      else ctx.ui.notify("switchSession is unavailable from this Pi UI context", "error");
      break;
    case "session.copy-id":
      return copySessionId(ctx);
    case "session.rename": {
      const currentName = pi.getSessionName() ?? "";
      const name = (await ctx.ui.editor("Rename session", currentName))?.trim();
      if (name && name !== currentName) pi.setSessionName(name);
      break;
    }
    case "session.split": {
      const action = await selectSessionSplit(ctx);
      if (!action) break;
      await executeSessionSplit(ctx, action);
      break;
    }
    case "session.prepare-handoff-doc-only":
    case "session.prepare-handoff-e2e": {
      const launches = selected.id === "session.prepare-handoff-e2e";
      const warning = launches
        ? "After the current operation finishes, Pi will prepare the brief and start a new session with auto-approve on."
        : "Pi will wait for the current operation to finish before preparing the brief.";
      if (await confirmAndSettle(ctx, selected.label, warning, "wait")) {
        dispatchCommand(pi, `/${selected.id.slice("session.".length)}`);
      }
      break;
    }
    case "session.tree":
      await navigateSessionTree(ctx, showPalette);
      break;
    case "session.compact":
      if (!await confirmAndSettle(ctx, selected.label, "Compacting now will stop the current operation.")) break;
      ctx.compact({
        onComplete: () => ctx.ui.notify("Context compacted", "info"),
        onError: (error: Error) =>
          ctx.ui.notify(`Compaction failed: ${error.message}`, "error"),
      });
      break;
    case "mcp.manage":
      if (await confirmIfBusy(ctx, selected.label, "Changing a server's settings can interrupt MCP tools used by the current operation.")) {
        dispatchCommand(pi, "/mcp");
      }
      break;
    case "lsp.manage":
      await manageLsp(ctx, showPalette);
      break;
    case "runtime.reload":
      if (typeof ctx.reload !== "function") ctx.ui.notify("reload is unavailable from this Pi UI context", "error");
      else if (await confirmAndSettle(ctx, selected.label, "Reloading now will stop the current operation and restart extensions.")) await ctx.reload();
      break;
    case "app.quit":
      if (await confirmIfBusy(ctx, selected.label, "Pi will quit once the current operation and queued messages finish.")) ctx.shutdown();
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

  pi.registerShortcut(PALETTE_SHORTCUT, {
    description: "Open command palette",
    handler: () => dispatchCommand(pi, "/palette"),
  });
}
