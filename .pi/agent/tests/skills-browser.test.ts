import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { initTheme, type ExtensionAPI, type ExtensionContext, type KeybindingsManager, type SessionEntry, type SlashCommandInfo, type Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth, type OverlayOptions, type TUI } from "@earendil-works/pi-tui";
import { IDLE_ONLY_PALETTE_ACTIONS, PALETTE_ITEMS } from "../lib/command-palette/catalog.ts";
import { paletteLayout, pickerLimit } from "../lib/command-palette/picker.ts";
import { listSkills, showSkills, SkillsBrowser, splitSkillDocument, type SkillItem } from "../lib/command-palette/skills.ts";

const command = (name: string, path: string, source: SlashCommandInfo["source"] = "skill"): SlashCommandInfo => ({
  name: source === "skill" ? `skill:${name}` : name, description: `${name} help`, source,
  sourceInfo: { path, source: "example-package", scope: "project", origin: "package" },
});
const message = (value: object) => ({ type: "message", message: value }) as SessionEntry;

test("Browse skills stays available while busy", () => {
  assert.ok(PALETTE_ITEMS.some((item) => item.id === "skills.browse"));
  assert.equal(IDLE_ONLY_PALETTE_ACTIONS.has("skills.browse"), false);
});

test("inventory preserves provenance and marks only recorded skill invocations and completed reads", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-skills-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const paths: Record<string, string> = Object.fromEntries(await Promise.all(["direct", "alias", "nested", "failed", "unread"].map(async (name) => {
    const dir = join(cwd, name);
    await mkdir(dir);
    const path = join(dir, "SKILL.md");
    await writeFile(path, name);
    return [name, path] as const;
  })));
  await symlink(paths.alias, join(cwd, "link.md"));
  const commands = [...Object.entries(paths).map(([name, path]) => command(name, path)), command("palette", "/palette", "extension")];
  const read = (id: string, path: string) => ({ type: "toolCall", name: "read", id, arguments: { path } });
  const result = (id: string, isError: boolean) => message({ role: "toolResult", toolCallId: id, isError, content: [{ type: "text", text: "body" }] });
  const branch = [
    message({ role: "user", content: [{ type: "text", text: `<skill name="direct" location="${paths.direct}">\nbody\n</skill>` }] }),
    message({ role: "assistant", content: [read("ok", "link.md"), read("bad", paths.failed), read("pending", paths.unread)] }),
    result("ok", false), result("bad", true),
    message({ role: "toolResult", toolCallId: "code", isError: false, nestedCalls: { calls: [
      { status: "ok", name: "read", arguments: { path: paths.nested } },
      { status: "error", name: "read", arguments: { path: paths.failed } },
    ] } }),
  ];
  assert.deepEqual((await listSkills(commands, branch, cwd)).map((skill) => [skill.name, skill.loaded, skill.source.source]), [
    ["alias", true, "example-package"], ["direct", true, "example-package"], ["failed", false, "example-package"],
    ["nested", true, "example-package"], ["unread", false, "example-package"],
  ]);
  assert.ok((await listSkills(commands, [], cwd)).every((skill) => !skill.loaded));
});

test("front matter keeps multiline fields and preserves indented Markdown", () => {
  const body = "    indented code\n\n# Heading\n";
  const metadata = "name: demo\ncustom:\n  - one\n  - two";
  assert.deepEqual(splitSkillDocument(`\uFEFF---\r\n${metadata}\n---\n\n${body}`), { metadata, body });
  assert.deepEqual(splitSkillDocument(`# Hello\n---\n${body}\n---`), { metadata: "", body: `# Hello\n---\n${body}\n---` });
});

test("compact picker aligns status prefixes and pins the dim legend on wide and narrow terminals", () => {
  const source = command("demo", "/tmp/demo/SKILL.md").sourceInfo;
  const skills: SkillItem[] = Array.from({ length: 15 }, (_, i) => ({
    name: `skill-${i}-${"界".repeat(22)}`, description: "private details", loaded: i % 2 === 0,
    source: i === 0 ? { ...source, origin: "top-level" } : i === 2 ? { ...source, origin: "top-level", scope: "temporary" } : source,
  }));
  const colors = { success: "\x1b[32m", muted: "\x1b[37m", dim: "\x1b[90m", thinkingMedium: "\x1b[34m", warning: "\x1b[33m" } as Record<string, string>;
  const theme = { fg: (color: string, text: string) => `${colors[color] ?? ""}${text}\x1b[39m`, bold: (text: string) => text, bg: (_: string, text: string) => text } as Theme;
  const keys = { matches: (data: string, action: string) => data === "down" && action === "tui.select.down" } as KeybindingsManager;
  for (const [columns, rows] of [[120, 30], [32, 14]]) {
    const width = paletteLayout(columns).pickerWidth;
    const tui = { terminal: { rows }, requestRender() {} } as unknown as TUI;
    const browser = new SkillsBrowser(skills, {} as ExtensionAPI, tui, theme, keys, () => {});
    const lines = browser.render(width);
    assert.equal(lines.length, 8 + pickerLimit(rows));
    assert.ok(lines.every((line) => visibleWidth(line) === width));
    assert.match(lines[5], /\x1b\[32mLOCAL/);
    assert.match(lines[6], /\x1b\[34mPLUGIN/);
    assert.match(lines[7], /\x1b\[33mTEMP/);
    assert.match(lines[5], /\x1b\[32m●\x1b\[39m skill-0-/);
    assert.match(lines[6], /\x1b\[37m○\x1b\[39m skill-1-/);
    assert.equal(stripTerminalSequences(lines[5]).indexOf("LOCAL"), stripTerminalSequences(lines[6]).indexOf("PLUGIN"));
    assert.doesNotMatch(lines.slice(5, -3).join("\n"), /private details|Loaded|example-package/);
    assert.match(lines.at(-3)!, /\x1b\[32m●.*\x1b\[90m Loaded(?: on this branch)? · .*\x1b\[37m○.*\x1b\[90m On demand/);
    for (let i = 0; i < 14; i++) browser.handleInput("down");
    const scrolled = browser.render(width);
    assert.match(stripTerminalSequences(scrolled.join("\n")), /› ● skill-14-/);
    assert.deepEqual(scrolled.slice(-3), lines.slice(-3));
  }
});

test("picker filters, expands into details without dispatching, scrolls, and returns to its query", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-skills-ui-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const skillPath = join(cwd, "SKILL.md");
  await writeFile(skillPath, `---\nname: second\ncustom: keep-me\n---\n\n${Array.from({ length: 25 }, (_, i) => `Paragraph ${i + 1}`).join("\n\n")}\n`);
  initTheme("dark", false);
  const theme = { fg: (_: string, text: string) => text, bold: (text: string) => text, bg: (_: string, text: string) => text } as Theme;
  let closed = false;
  let rendered: (() => void) | undefined;
  const tui = { terminal: { columns: 90, rows: 16 }, requestRender: () => rendered?.() } as unknown as TUI;
  const pi = {
    getCommands: () => [command("first", "/tmp/one/SKILL.md"), command("second", skillPath)],
    exec: async () => ({ stdout: ".\n└── SKILL.md\n", stderr: "", code: 0 }),
  } as unknown as ExtensionAPI;
  const keys = { matches: (data: string, action: string) => ({ "tui.select.confirm": "\r", "tui.select.cancel": "\x1b" })[action] === data } as KeybindingsManager;
  let start!: (overlay: { browser: SkillsBrowser; options: OverlayOptions }) => void;
  const ready = new Promise<{ browser: SkillsBrowser; options: OverlayOptions }>((resolve) => { start = resolve; });
  const ctx = {
    mode: "tui", cwd, sessionManager: { getBranch: () => [] },
    ui: { custom: (factory: (tui: TUI, theme: Theme, keys: KeybindingsManager, done: () => void) => SkillsBrowser, { overlayOptions }: { overlayOptions: OverlayOptions }) => new Promise<void>((resolve) => {
      const browser = factory(tui, theme, keys, () => { closed = true; resolve(); });
      start({ browser, options: overlayOptions });
    }) },
  } as unknown as ExtensionContext;
  const interaction = showSkills(pi, ctx);
  const { browser, options } = await ready;
  const screen = () => {
    options.visible!(90, 16);
    return stripTerminalSequences(browser.render(options.width === "100%" ? 90 : Number(options.width)).join("\n"));
  };
  for (const char of "scnd") browser.handleInput(char);
  assert.match(screen(), /second/);
  assert.doesNotMatch(screen(), /first|second help/);
  assert.equal(options.anchor, "center");
  assert.equal(options.width, paletteLayout(90).pickerWidth);
  options.visible!(32, 14);
  assert.equal(options.width, paletteLayout(32).pickerWidth);
  browser.handleInput("\r");
  await new Promise<void>((resolve) => { rendered = resolve; });
  assert.match(screen(), /custom: keep-me/);
  assert.match(screen(), /Description: second help/);
  assert.equal(options.width, "100%");
  assert.match(screen(), /└── SKILL\.md/);
  browser.handleInput("\x1b[6~");
  assert.match(screen(), /Paragraph 1/);
  browser.handleInput("G");
  assert.match(screen(), /Paragraph 25/);
  browser.handleInput("\x1b");
  assert.match(screen(), /scnd/);
  assert.equal(options.width, paletteLayout(90).pickerWidth);
  assert.equal(closed, false);
  browser.handleInput("\x1b");
  await interaction;
  assert.equal(closed, true);
});
