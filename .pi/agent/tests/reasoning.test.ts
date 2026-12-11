import assert from "node:assert/strict";
import test, { before } from "node:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AssistantMessageComponent, InteractiveMode, getMarkdownTheme,
  initTheme, getPackageDir,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { readAppearance, type ReasoningDisplayMode } from "../lib/config/appearance.ts";
import { ReasoningDisplayController } from "../lib/visual-polish/reasoning-display.ts";
import { installReasoningPresentation, reasoningRunCounts, ReasoningBlock, REASONING_ICON } from "../lib/visual-polish/reasoning.ts";
import { paletteItemsForReasoningMode, IDLE_ONLY_PALETTE_ACTIONS } from "../lib/command-palette/catalog.ts";

before(() => initTheme(undefined, false));
const { loadThemeFromPath } = await import(pathToFileURL(join(getPackageDir(), "dist/modes/interactive/theme/theme.js")).href);
const theme = loadThemeFromPath(new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url).pathname, "truecolor");
const thinking = (text: string) => ({ type: "thinking", thinking: text, thinkingSignature: "opaque-provider-signature" });
const text = (value: string) => ({ type: "text", text: value });
const message = (content: any[]) => ({ role: "assistant", content, stopReason: "stop" } as any);
const plain = (component: any, width = 80): string[] => component.render(width).map(stripTerminalSequences);
const click = (y: number, height: number) => ({ type: "click", button: "left", x: 5, y, screenX: 5, screenY: y, width: 80, height });

function install(getMode: () => ReasoningDisplayMode = () => "full") {
  return installReasoningPresentation({ getTheme: () => theme, getMode, controlClass: false });
}

test("reasoning defaults to full and persists without overwriting other appearance preferences", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-reasoning-"));
  const path = join(dir, "appearance.json");
  assert.equal((await readAppearance(path)).reasoningDisplay, "full");
  await writeFile(path, JSON.stringify({ subagentRole: "scout", activityIndicator: false, future: 7 }));
  const changes: string[] = [];
  const controller = new ReasoningDisplayController({ path, onChange: (config) => changes.push(config.reasoningDisplay) });
  assert.equal(controller.getMode(), "full");
  assert.equal(controller.toggle(), "minimized");
  assert.equal((await readAppearance(path)).reasoningDisplay, "minimized");
  assert.deepEqual(changes, ["minimized"]);
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.equal(saved.subagentRole, "scout"); assert.equal(saved.activityIndicator, false); assert.equal(saved.future, 7);
  assert.equal(new ReasoningDisplayController({ path }).getMode(), "minimized");
  assert.equal(controller.toggle(), "full");
  assert.equal(new ReasoningDisplayController({ path }).getMode(), "full");
  await writeFile(path, JSON.stringify({ reasoningDisplay: "hidden", future: 9 }));
  assert.equal((await readAppearance(path)).reasoningDisplay, "full");
});

test("counts provider items per contiguous run, not words, Markdown headings or deltas", () => {
  assert.deepEqual(reasoningRunCounts(message([thinking("**One**\n\n**Two**"), thinking(" "), thinking("Third"), text("Answer"), thinking("Fourth")])), [2, 1]);
  assert.deepEqual(reasoningRunCounts(message([thinking(""), text("Answer")])), []);
  assert.deepEqual(reasoningRunCounts(message([text("Answer")])), []);
});

test("full mode frames actual native reasoning, with no clickable region", () => {
  const restore = install();
  try {
    const component = new AssistantMessageComponent(message([thinking("Provider item one"), thinking("Provider item two")]));
    const lines = plain(component);
    const header = lines.findIndex((line) => line.includes("Reasoning"));
    assert.match(lines[header], /╭.*Reasoning/);
    assert.ok(lines[header].includes(REASONING_ICON));
    assert.match(lines.join("\n"), /Provider item one/);
    assert.match(lines.join("\n"), /Provider item two/);
    assert.match(lines.join("\n"), /╰─+╯/);
    for (const y of [header, header + 1, lines.length - 1]) {
      assert.equal(component.handleMouse(click(y, lines.length) as any), undefined);
      assert.deepEqual(plain(component), lines, "clicking must not fold or hide reasoning");
    }
    assert.equal((component as any).contentContainer.children.some((child: any) => typeof child?.onMouse === "function"), false);
  } finally { restore(); }
});

test("minimized mode is non-clickable icon + label + count, preserving original payloads", () => {
  let mode: ReasoningDisplayMode = "minimized";
  const restore = install(() => mode);
  const payload = message([thinking("First provider item"), thinking("Second provider item")]);
  const before = JSON.stringify(payload);
  try {
    const component = new AssistantMessageComponent(payload, true, getMarkdownTheme(), "");
    const lines = plain(component);
    assert.equal(lines.filter((line) => line.trim()).length, 1);
    const header = lines.findIndex((line) => line.includes("Reasoning"));
    assert.match(lines[header], /Reasoning · 2 items/);
    assert.doesNotMatch(lines.join("\n"), /First provider|Second provider|▸|▾/);
    assert.equal(component.handleMouse(click(header, lines.length) as any), undefined);
    assert.equal(mode, "minimized");
    mode = "full";
    assert.match(plain(component).join("\n"), /First provider item/);
    mode = "minimized";
    assert.doesNotMatch(plain(component).join("\n"), /First provider item/);
    assert.equal(JSON.stringify(payload), before);
  } finally { restore(); }
});

test("a provider without reasoning or with only an empty signature gets no empty frame", () => {
  const restore = install();
  try {
    for (const payload of [message([text("Ordinary answer")]), message([thinking(""), text("Ordinary answer")]), message([thinking(" ")])]) {
      const component = new AssistantMessageComponent(payload);
      assert.doesNotMatch(plain(component).join("\n"), /Reasoning|╭|╰/);
    }
  } finally { restore(); }
});

test("text and tool-call order and normal assistant prompt markers remain native", () => {
  const restore = install();
  try {
    const payload = message([text("Before"), thinking("Middle"), text("After"), thinking("Last")]);
    const component = new AssistantMessageComponent(payload);
    const lines = plain(component);
    const rendered = lines.join("\n");
    assert.ok(rendered.indexOf("Before") < rendered.indexOf("Middle"));
    assert.ok(rendered.indexOf("Middle") < rendered.indexOf("After"));
    assert.ok(rendered.indexOf("After") < rendered.indexOf("Last"));
    assert.equal(lines.filter((line) => line.includes("Reasoning")).length, 2);
    const raw = component.render(80).join("\n");
    assert.equal(raw.split("\x1b]133;A\x07").length - 1, 1);
    component.updateContent(message([thinking("Tool reasoning"), { type: "toolCall", id: "a", name: "read", arguments: {} }]));
    assert.equal((component as any).hasToolCalls, true);
    assert.doesNotMatch(component.render(80).join("\n"), /\x1b\]133;A/);
  } finally { restore(); }
});

test("streaming retains native Markdown transforms and increments counts only for new items", () => {
  let mode: ReasoningDisplayMode = "full";
  const contexts: any[] = [];
  const restore = install(() => mode);
  try {
    const transform = (markdown: string, context: any) => { contexts.push(context); return `Transformed: ${markdown}`; };
    const component = new AssistantMessageComponent(undefined, false, getMarkdownTheme(), "", 1, [transform]);
    component.updateContent(message([thinking("first delta")]), true);
    assert.match(plain(component).join("\n"), /Transformed: first delta/);
    assert.equal(contexts.at(-1).messageType, "assistant-thinking");
    assert.equal(contexts.at(-1).isStreaming, true);
    component.updateContent(message([thinking("first delta plus more words")]), true);
    mode = "minimized";
    assert.match(plain(component).join("\n"), /1 item\b/);
    component.updateContent(message([thinking("first delta plus more words"), thinking("new provider item")]), false);
    assert.match(plain(component).join("\n"), /2 items/);
    mode = "full";
    assert.match(plain(component).join("\n"), /new provider item/);
    assert.equal(contexts.at(-1).isStreaming, false);
  } finally { restore(); }
});

test("both display modes remain width-safe and retain the final provider text", () => {
  let mode: ReasoningDisplayMode = "full";
  const restore = install(() => mode);
  try {
    const component = new AssistantMessageComponent(message([thinking("你好 " + "word ".repeat(120) + "final provider text")]));
    for (const width of [1, 2, 4, 8, 12, 25, 80]) for (const next of ["full", "minimized"] as const) {
      mode = next;
      assert.ok(component.render(width).every((line: string) => visibleWidth(line) <= width), `${width}/${mode}`);
    }
    mode = "full";
    assert.match(plain(component).join("\n"), /final provider text/);
  } finally { restore(); }
});

test("reload restores hooks and previously streamed views without stacking frames", () => {
  const prototype = AssistantMessageComponent.prototype;
  const original = prototype.updateContent;
  const old = install();
  const component = new AssistantMessageComponent(message([]));
  component.updateContent(message([thinking("Provider text")]));
  const current = install();
  old();
  component.updateContent(message([thinking("Provider text")]));
  assert.equal(plain(component).filter((line) => line.includes("Reasoning")).length, 1);
  current();
  assert.equal(prototype.updateContent, original);
  assert.doesNotMatch(plain(component).join("\n"), /Reasoning|╭/);
  assert.equal((component as any).contentContainer.children.some((child: any) => typeof child?.onMouse === "function"), true);
});

test("native Ctrl+T toggles the same global mode, including with no reasoning messages", () => {
  let mode: ReasoningDisplayMode = "full";
  const statuses: string[] = [];
  const original = (InteractiveMode.prototype as any).toggleThinkingBlockVisibility;
  const restore = installReasoningPresentation({
    getTheme: () => theme, getMode: () => mode,
    toggleMode: () => { mode = mode === "full" ? "minimized" : "full"; return mode; },
  });
  try {
    const owner: any = { hideThinkingBlock: true, showStatus: (value: string) => statuses.push(value), ui: { requestRender() {} } };
    (InteractiveMode.prototype as any).toggleThinkingBlockVisibility.call(owner);
    assert.equal(mode, "minimized");
    mode = "full"; // palette changed it independently of the native hide flag
    (InteractiveMode.prototype as any).toggleThinkingBlockVisibility.call(owner);
    assert.equal(mode, "minimized");
    (InteractiveMode.prototype as any).toggleThinkingBlockVisibility.call(owner);
    assert.equal(mode, "full");
    assert.deepEqual(statuses, ["Reasoning display: minimized", "Reasoning display: minimized", "Reasoning display: full"]);
  } finally { restore(); }
  assert.equal((InteractiveMode.prototype as any).toggleThinkingBlockVisibility, original);
});

test("legacy native settings synchronize with the global display preference", () => {
  let mode: ReasoningDisplayMode = "minimized";
  class Controls {
    hideThinkingBlock = false;
    toggleThinkingBlockVisibility() { throw new Error("native hiding must not run"); }
    updateThinkingBlockVisibility() { return this.hideThinkingBlock; }
    showSettingsSelector() { return this.hideThinkingBlock; }
  }
  const restore = installReasoningPresentation({
    getTheme: () => theme, getMode: () => mode,
    toggleMode: () => { mode = mode === "full" ? "minimized" : "full"; return mode; },
    setMode: (next) => { mode = next; return next; }, controlClass: Controls,
  });
  try {
    const owner = new Controls();
    assert.equal(owner.showSettingsSelector(), true);
    owner.hideThinkingBlock = false;
    owner.updateThinkingBlockVisibility();
    assert.equal(mode, "full");
  } finally { restore(); }
});

test("palette displays the current mode, toggles globally and stays available while busy", () => {
  for (const mode of ["full", "minimized"] as const) {
    const item = paletteItemsForReasoningMode(mode).find((candidate) => candidate.id === "appearance.reasoning")!;
    assert.equal(item.label, `Reasoning display: ${mode}`);
    assert.match(item.description, new RegExp(mode === "full" ? "minimized" : "full"));
    assert.equal(IDLE_ONLY_PALETTE_ACTIONS.has(item.id), false);
  }
  assert.equal("handleMouse" in ReasoningBlock.prototype, false);
});


test("failed persistence leaves the previous display mode and preferences intact", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-reasoning-readonly-"));
  let changed = false;
  const controller = new ReasoningDisplayController({ path: directory, onChange() { changed = true; } });
  assert.equal(controller.getMode(), "full");
  assert.throws(() => controller.toggle());
  assert.equal(controller.getMode(), "full");
  assert.equal(changed, false);
});

test("minimized reasoning doesn't render or parse the hidden body", () => {
  let mode: ReasoningDisplayMode = "minimized";
  let renders = 0;
  const block = new ReasoningBlock({ render: () => { renders++; return ["full provider text"]; } }, 3, () => theme, () => mode);
  assert.match(plain(block).join("\n"), /Reasoning · 3 items/);
  assert.equal(renders, 0);
  mode = "full";
  assert.match(plain(block).join("\n"), /full provider text/);
  assert.equal(renders, 1);
});

test("reasoning header and panel follow live Mocha/Latte changes in both modes", () => {
  const latte = loadThemeFromPath(new URL("../themes/catppuccin-neutral-latte.json", import.meta.url).pathname, "truecolor");
  let activeTheme = theme;
  let mode: ReasoningDisplayMode = "full";
  const body = { render: () => ["readable provider text"] };
  const block = new ReasoningBlock(body, 1, () => activeTheme, () => mode);
  for (const next of [theme, latte]) for (const nextMode of ["full", "minimized"] as const) {
    activeTheme = next; mode = nextMode;
    const lines = block.render(80).join("\n");
    assert.ok(lines.includes(activeTheme.getFgAnsi("accent")));
    assert.match(stripTerminalSequences(lines), /Reasoning/);
  }
});

test("provider failures and truncated responses remain visible outside minimized reasoning", () => {
  const restore = install(() => "minimized");
  try {
    const failure = new AssistantMessageComponent({ ...message([thinking("Provider reasoning")]), stopReason: "error", errorMessage: "Provider failed" });
    assert.match(plain(failure).join("\n"), /Provider failed/);
    const truncated = new AssistantMessageComponent({ ...message([thinking("Provider reasoning")]), stopReason: "length" });
    assert.match(plain(truncated).join("\n"), /Response was truncated/);
  } finally { restore(); }
});


test("full reasoning frame inherits chat background instead of filling the panel", () => {
  const block = new ReasoningBlock({ render: () => ["provider reasoning"] }, 1, () => theme, () => "full");
  const lines = block.render(80).join("\n");
  assert.match(stripTerminalSequences(lines), /╭.*Reasoning/);
  assert.doesNotMatch(lines, /\x1b\[48;/);
});
