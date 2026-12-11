import { readFile, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { getMarkdownTheme, parseSkillBlock, type ExtensionAPI, type ExtensionContext, type KeybindingsManager, type SessionEntry, type SlashCommandInfo, type Theme } from "@earendil-works/pi-coding-agent";
import { Input, Markdown, matchesKey, replaceControlCharacters, stripTerminalSequences, truncateToWidth, wrapTextWithAnsi, type OverlayOptions, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { UI_BACKGROUNDS, UI_COLORS } from "../visual-polish/colors.ts";
import { fuzzyScore } from "./fuzzy.ts";
import { PICKER_CHROME_ROWS, pad, paletteLayout, pickerLimit, pickerPanel, truncate } from "./picker.ts";

const clean = (text: string) => stripTerminalSequences(text).replace(/\r\n?/g, "\n").split("\n")
  .map((line) => replaceControlCharacters(line.replace(/\t/g, "    "))).join("\n");
const oneLine = (text: string) => clean(text).replace(/\s+/g, " ").trim();
const readPath = (path: string, cwd: string) => resolve(cwd, path.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir()));

export interface SkillItem {
  name: string;
  description: string;
  source: SlashCommandInfo["sourceInfo"];
  loaded: boolean;
}

function skillType({ source }: SkillItem) {
  if (source.origin === "package") return { label: "PLUGIN", color: "thinkingMedium" } as const;
  if (source.scope === "temporary") return { label: "TEMP", color: UI_COLORS.warning } as const;
  return { label: "LOCAL", color: UI_COLORS.success } as const;
}

export async function listSkills(commands: readonly SlashCommandInfo[], branch: readonly SessionEntry[], cwd: string): Promise<SkillItem[]> {
  const skills = commands.filter(({ source }) => source === "skill");
  const paths = new Set<string>();
  const reads = new Map<string, string>();
  const recordRead = (name: string, args: unknown) => {
    if (name !== "read" || !args || typeof args !== "object") return;
    const { path, offset } = args as { path?: unknown; offset?: unknown };
    if (typeof path === "string" && (offset === undefined || offset === 0 || offset === 1) && /\.md$/i.test(path)) {
      paths.add(readPath(path, cwd));
    }
  };
  for (const entry of branch) {
    if (entry.type !== "message") continue;
    const msg = entry.message;
    if (msg.role === "user") {
      const parts = typeof msg.content === "string" ? [msg.content] : msg.content.flatMap((part) => part.type === "text" ? [part.text] : []);
      for (const text of parts) {
        const block = parseSkillBlock(text);
        if (block && skills.some((skill) => skill.name === `skill:${block.name}`)) paths.add(readPath(block.location, cwd));
      }
    } else if (msg.role === "assistant") {
      for (const part of msg.content) {
        if (part.type !== "toolCall" || part.name !== "read") continue;
        // The path only counts after its corresponding result succeeds.
        const { path, offset } = part.arguments;
        if (typeof path === "string" && (offset === undefined || offset === 0 || offset === 1)) reads.set(part.id, path);
      }
    } else if (msg.role === "toolResult") {
      const path = reads.get(msg.toolCallId);
      if (!msg.isError && path && msg.content.some((part) => part.type === "text" && part.text.trim())) recordRead("read", { path });
      for (const call of msg.nestedCalls?.calls ?? []) {
        if (call.status === "ok") recordRead(call.name, call.arguments);
      }
    }
  }
  // Resolve symlinks so home and package paths can refer to the same skill.
  const canonical = (path: string) => realpath(path).catch(() => path);
  const loadedPaths = new Set(await Promise.all([...paths].map(canonical)));
  return (await Promise.all(skills.map(async (skill) => ({
    name: skill.name.replace(/^skill:/, ""),
    description: skill.description ?? "",
    source: skill.sourceInfo,
    loaded: loadedPaths.has(await canonical(skill.sourceInfo.path)) || paths.has(skill.sourceInfo.path),
  })))).sort((a, b) => a.name.localeCompare(b.name));
}

export function splitSkillDocument(text: string): { metadata: string; body: string } {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const match = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(normalized);
  return match?.index === 0 ? { metadata: match[1].trimEnd(), body: normalized.slice(match[0].length).replace(/^(?:[ \t]*\n)+/, "") } : { metadata: "", body: normalized };
}

const treeIgnore = ".git|node_modules|.pixi|.venv|.ruff_cache|__pycache__";

async function readDocument(pi: ExtensionAPI, skill: SkillItem, signal: AbortSignal) {
  const path = skill.source.path;
  const [text, tree] = await Promise.all([
    readFile(path, { encoding: "utf8", signal }),
    // Use the same eza options as the shell's tree alias, with bounded depth.
    pi.exec("eza", ["--tree", "--icons=always", "--color=always", "-a", "--group-directories-last", "-I", treeIgnore, "--level=3", "--", "."], {
      cwd: dirname(path), timeout: 2000, signal,
    }).then((result) => result.code === 0 ? result.stdout.trimEnd() : "Directory tree unavailable (eza failed).")
      .catch(() => "Directory tree unavailable (eza not found)."),
  ]);
  return { ...splitSkillDocument(clean(text)), tree };
}

type Document = Awaited<ReturnType<typeof readDocument>>;

export class SkillsBrowser {
  private readonly search: Input;
  private selected = 0;
  private first = 0;
  private scroll = 0;
  private maxScroll = 0;
  private page = 1;
  private skill?: SkillItem;
  private document?: Document;
  private markdown?: Markdown;
  private cached?: { width: number; lines: string[] };
  private error?: string;
  private pending?: AbortController;
  private hasFocus = false;

  private readonly skills: SkillItem[];
  private readonly pi: ExtensionAPI;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly keys: KeybindingsManager;
  private readonly done: () => void;

  constructor(skills: SkillItem[], pi: ExtensionAPI, tui: TUI, theme: Theme, keys: KeybindingsManager, done: () => void) {
    this.skills = skills;
    this.pi = pi;
    this.tui = tui;
    this.theme = theme;
    this.search = new Input({ placeholder: "Type to search skills", placeholderStyle: (text) => theme.fg(UI_COLORS.subtle, text) });
    this.keys = keys;
    this.done = done;
  }

  get showingDetails() { return this.skill !== undefined; }
  get focused() { return this.hasFocus; }
  set focused(value: boolean) { this.hasFocus = value; this.search.focused = value && !this.skill; }

  private filtered() {
    const query = this.search.getValue().trim();
    if (!query) return this.skills;
    return this.skills.flatMap((skill) => {
      const category = `${skillType(skill).label} ${skill.source.source}`;
      const score = fuzzyScore(query, { id: skill.name, label: skill.name, description: skill.description, category });
      return score === null ? [] : [{ skill, score }];
    }).sort((a, b) => a.score - b.score).map(({ skill }) => skill);
  }

  private open(skill: SkillItem) {
    this.skill = skill;
    this.search.focused = false;
    this.scroll = this.maxScroll = 0;
    const controller = this.pending = new AbortController();
    void readDocument(this.pi, skill, controller.signal).then((document) => {
      if (controller.signal.aborted) return;
      this.document = document;
      this.markdown = new Markdown(document.body, 0, 0, getMarkdownTheme());
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) this.error = oneLine(error instanceof Error ? error.message : String(error));
    }).finally(() => { if (!controller.signal.aborted) this.tui.requestRender(); });
  }

  private back() {
    this.pending?.abort();
    this.skill = this.document = this.markdown = this.cached = this.error = undefined;
    this.search.focused = this.hasFocus;
  }

  handleInput(data: string) {
    if (this.keys.matches(data, "tui.select.cancel")) {
      if (this.skill) this.back(); else this.done();
    } else if (this.skill) {
      if (matchesKey(data, "up") || data === "k") this.move(-1);
      if (matchesKey(data, "down") || data === "j") this.move(1);
      if (matchesKey(data, "pageUp")) this.move(-this.page);
      if (matchesKey(data, "pageDown") || data === " ") this.move(this.page);
      if (matchesKey(data, "home") || data === "g") this.scroll = 0;
      if (matchesKey(data, "end") || data === "G") this.scroll = this.maxScroll;
    } else {
      const rows = this.filtered();
      if (this.keys.matches(data, "tui.select.confirm")) {
        const item = rows[this.selected];
        if (item) this.open(item);
      } else if (this.keys.matches(data, "tui.select.up")) this.selected = Math.max(0, this.selected - 1);
      else if (this.keys.matches(data, "tui.select.down")) this.selected = Math.max(0, Math.min(rows.length - 1, this.selected + 1));
      else {
        const old = this.search.getValue();
        this.search.handleInput(data);
        if (this.search.getValue() !== old) this.selected = this.first = 0;
      }
    }
    this.tui.requestRender();
  }

  handleMouse(event: TuiMouseEvent) {
    if (!this.skill || event.type !== "wheel" || !event.wheelDelta) return;
    this.move(event.wheelDelta);
    return { handled: true, render: true };
  }

  private move(amount: number) { this.scroll = Math.max(0, Math.min(this.maxScroll, this.scroll + amount)); }
  invalidate() { this.cached = undefined; this.markdown?.invalidate(); this.search.invalidate(); }
  dispose() { this.pending?.abort(); }

  private status(loaded: boolean) { return this.theme.fg(loaded ? UI_COLORS.success : UI_COLORS.muted, loaded ? "●" : "○"); }

  private documentLines(width: number): string[] {
    if (this.cached?.width === width) return this.cached.lines;
    if (!this.document) return wrapTextWithAnsi(this.error ? `Unable to read skill: ${this.error}` : "Reading skill…", width);
    const { metadata, tree } = this.document;
    const label = (text: string) => this.theme.fg("accent", this.theme.bold(text));
    const lines = [
      ...wrapTextWithAnsi(`Path: ${oneLine(this.skill!.source.path)}`, width),
      ...wrapTextWithAnsi(`Source: ${oneLine(this.skill!.source.source)} · ${this.skill!.source.scope}`, width),
      ...(this.skill!.description ? wrapTextWithAnsi(`Description: ${oneLine(this.skill!.description)}`, width) : []), "",
      ...(metadata ? [label("Front matter"), ...wrapTextWithAnsi(metadata, width), ""] : []),
      label("Skill directory (3 levels)"), ...tree.split("\n").flatMap((line) => wrapTextWithAnsi(line, width)), "",
      label("Skill body"), "", ...this.markdown!.render(width),
    ];
    this.cached = { width, lines };
    return lines;
  }

  private renderPicker(width: number, height: number): string[] {
    if (width < 6) return [];
    const { inner, top, bottom, row } = pickerPanel(width, this.theme, UI_COLORS.primary);
    const page = pickerLimit(height);
    const rows = this.filtered();
    this.first = Math.max(0, Math.min(this.first, this.selected, rows.length - page), this.selected - page + 1);
    const [input = ""] = this.search.render(Math.max(1, inner - 4));
    const prompt = row(` ${this.theme.fg(UI_COLORS.primary, "> ")}${input}`);
    const lines = [top];
    if (height >= 6) lines.push(row(` ${this.theme.bold(this.theme.fg(UI_COLORS.primary, "Browse skills"))}`));
    if (height > PICKER_CHROME_ROWS) lines.push(row(""));
    lines.push(prompt);
    if (height > PICKER_CHROME_ROWS) lines.push(row(` ${this.theme.fg(UI_COLORS.border, "─".repeat(inner - 2))}`));

    const typeWidth = Math.min(6, Math.max(0, Math.floor((inner - 5) / 3)));
    const nameWidth = Math.max(0, inner - (typeWidth ? typeWidth + 8 : 6));
    if (!rows.length) lines.push(row(` ${this.theme.fg(UI_COLORS.warning, this.skills.length ? "No matching skills" : "No skills available")}`));
    for (const [i, skill] of rows.slice(this.first, this.first + page).entries()) {
      const active = i + this.first === this.selected;
      const marker = active ? this.theme.fg(UI_COLORS.primary, "›") : " ";
      const name = this.theme.fg(active ? UI_COLORS.text : UI_COLORS.secondary, pad(truncate(oneLine(skill.name), nameWidth), nameWidth));
      const { label, color } = skillType(skill);
      const type = typeWidth ? `  ${this.theme.fg(color, pad(truncate(label, typeWidth), typeWidth))}` : "";
      const content = ` ${marker} ${this.status(skill.loaded)} ${name}${type} `;
      lines.push(row(active ? this.theme.bg(UI_BACKGROUNDS.selection, content) : content));
    }
    const dim = (text: string) => this.theme.fg(UI_COLORS.subtle, text);
    if (height >= 5) {
      const loaded = inner >= 40 ? " Loaded on this branch · " : " Loaded · ";
      lines.push(row(` ${this.status(true)}${dim(loaded)}${this.status(false)}${dim(" On demand")}`));
    }
    if (height > PICKER_CHROME_ROWS) {
      lines.push(row(` ${dim(inner >= 36 ? "↑↓ move · enter details · esc close" : "↑↓ move · ↵ details · Esc")}`));
    }
    lines.push(bottom);
    return lines.slice(0, height);
  }

  render(width: number): string[] {
    const height = Math.max(1, this.tui.terminal.rows);
    if (!this.skill) return this.renderPicker(width, height);

    const inset = width >= 12 ? 2 : 0;
    const inner = Math.max(1, width - 2 * inset);
    const title = `${this.status(this.skill.loaded)} ${oneLine(this.skill.name)}  ·  ${this.skill.loaded ? "Loaded" : "Available on demand"}`;
    const body = this.documentLines(inner);
    this.page = Math.max(1, height - 4);
    this.maxScroll = Math.max(0, body.length - this.page);
    this.move(0);
    const visible = body.slice(this.scroll, this.scroll + this.page);
    const lines = [this.theme.bold(this.theme.fg("accent", title)), "", ...visible, ...Array<string>(this.page - visible.length).fill(""), "",
      this.theme.fg("muted", `↑↓ / PgUp/PgDn scroll  ·  Esc back  ·  ${this.scroll + 1}–${Math.min(body.length, this.scroll + this.page)} of ${body.length}`)];
    return lines.slice(0, height).map((line) => `${" ".repeat(inset)}${truncateToWidth(line, inner, "…", true)}${" ".repeat(inset)}`);
  }
}

export async function showSkills(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
  if (ctx.mode !== "tui") return;
  const skills = await listSkills(pi.getCommands(), ctx.sessionManager.getBranch(), ctx.cwd);
  let browser: SkillsBrowser | undefined;
  const overlayOptions: OverlayOptions = {
    anchor: "center",
    // Recompute before each layout so Enter/Esc can switch sizes in place.
    visible: (columns, rows) => {
      overlayOptions.width = browser?.showingDetails ? "100%" : paletteLayout(columns).pickerWidth;
      overlayOptions.maxHeight = rows;
      return true;
    },
  };
  try {
    await ctx.ui.custom<void>((tui, theme, keys, done) => browser = new SkillsBrowser(skills, pi, tui, theme, keys, () => done()), {
      overlay: true,
      overlayOptions,
    });
  } finally {
    browser?.dispose();
  }
}
