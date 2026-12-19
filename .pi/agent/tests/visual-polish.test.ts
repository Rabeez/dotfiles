import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { before } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  ScrollView,
  VStack,
  TruncatedText,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { loadThemeFromPath } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";

import {
  getScrollbarGeometry,
  getScrollViewBox,
  renderLayoutFrame,
} from "../node_modules/@earendil-works/pi-tui/dist/layout.js";
import { installChatScrollbar } from "../lib/visual-polish/ui-hooks.ts";

import visualPolish, {
  activityMessage,
  colorizeSubagentRoles,
  fitFooterLine,
  footerLayout,
  footerIndicators,
  installQueuedMessageColors,
  installScrollToEndPill,
} from "../extensions/visual-polish.ts";

// Pi's syntax highlighter uses the global theme, not the renderer's theme stub.
before(() => initTheme(undefined, false));

test("activity line keeps the passive interrupt hint dim and promotes confirmation", async () => {
  const taggedTheme = {
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
  };
  assert.equal(
    activityMessage(taggedTheme, "Streaming", "medium", 68),
    "Streaming · medium · 68s · <dim>esc interrupt</dim>",
  );
  assert.equal(
    activityMessage(taggedTheme, "Streaming", "medium", 68, true),
    "Streaming · medium · 68s · <warning>esc again</warning>",
  );
});

test("jump-to-bottom indicator keeps its label and renders as a Blue pill", async () => {
  const original = () => "\x1b[2m ↓ Jump to latest message · ctrl+end \x1b[0m";
  const tui: any = { scrollToEndIndicator: original };
  const pillTheme = {
    colors: { mdLink: "#89b4fa", userMessageBg: "#1e1e2e" },
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
    style: (text: string, style: any) =>
      `<fg=${style.fg};bg=${style.bg};bold=${style.bold}>${text}</>`,
  };
  const restore = installScrollToEndPill(tui, pillTheme);
  assert.equal(
    tui.scrollToEndIndicator(),
    "<mdLink></mdLink><fg=#1e1e2e;bg=#89b4fa;bold=true> ↓ Jump to latest message · ctrl+end </><mdLink></mdLink>",
  );
  restore();
  assert.equal(tui.scrollToEndIndicator, original);
});

test("queued message labels use the accent treatment", async () => {
  const taggedTheme = {
    bold: (text: string) => `<b>${text}</b>`,
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
  };
  const restore = installQueuedMessageColors(taggedTheme);
  try {
    const output = new TruncatedText("Follow-up: check the tests")
      .render(120)
      .join("\n");
    assert.match(output, /<b><accent>Follow-up:<\/accent><\/b>/);
    assert.match(output, /<muted>check the tests<\/muted>/);
  } finally {
    restore();
  }
});

test("footer fitting preserves right-side model state", async () => {
  const line = fitFooterLine(
    "PI very-long-project-name",
    "openai/gpt-5.6-sol · high",
    42,
  );
  assert.equal(visibleWidth(line), 42);
  assert.match(line, /openai\/gpt-5\.6-sol · high$/);
});

test("compact footer keeps context and model while dropping detailed status", async () => {
  const theme = {
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
    getThinkingBorderColor: (level: string) => (text: string) =>
      `<thinking=${level}>${text}</thinking>`,
  };
  const common = {
    sidebarVisible: false,
    indicators: footerIndicators(theme, true, true),
    location: "~/Programming/project (main)",
    statuses: "$1.23",
    controlIndicator: "<error>ctrl+c again to exit</error>",
    context: "42% ctx",
    contextToken: "muted",
    quota: "25% quota used",
    quotaToken: "muted",
    provider: "openai",
    model: "gpt-5.6-sol",
    thinking: "high",
  };
  const compact = footerLayout(theme, { ...common, compact: true });
  assert.equal(compact.left, "<mdLink>󰷪 </mdLink><bashMode> </bashMode>");
  assert.match(compact.right, /42% ctx/);
  assert.match(compact.right, /gpt-5\.6-sol/);
  assert.doesNotMatch(compact.right, / /);
  assert.match(compact.right, /ctrl\+c again to exit/);
  assert.doesNotMatch(
    `${compact.left}${compact.right}`,
    /\$1\.23|quota|openai|high|Programming|main/,
  );

  const full = footerLayout(theme, { ...common, compact: false });
  assert.match(full.left, /Programming\/project \(main\)/);
  assert.match(full.left, /\$1\.23/);
  assert.match(full.right, /25% quota used/);
  assert.ok(full.left.startsWith(compact.left));
  assert.match(full.right, /openai\/gpt-5\.6-sol/);
  assert.match(full.right, /high/);
});

test("footer indicators use the active Catppuccin Blue and Peach", () => {
  const themeDirectory = fileURLToPath(new URL("../themes", import.meta.url));
  for (const name of ["catppuccin-neutral-mocha", "catppuccin-neutral-latte"]) {
    const theme = loadThemeFromPath(join(themeDirectory, `${name}.json`));
    assert.equal(footerIndicators(theme, false, false), "");
    assert.equal(footerIndicators(theme, false, true), theme.fg("bashMode", " "));
    assert.equal(footerIndicators(theme, true, false), theme.fg("mdLink", "󰷪 "));
  }
});

test("installed footer renders compact and full layouts with Pi's real theme API", async () => {
  const handlers = new Map<string, (...args: any[]) => any>();
  const listeners = new Map<string, (data: unknown) => void>();
  const { EVENTS } = await import("../lib/contracts/events.ts");
  let frames: string[] = [];
  let spinnerInstalls = 0;
  let footerFactory:
    ((tui: any, theme: any, footerData: any) => any) | undefined;
  const pi = {
    on(name: string, handler: (...args: any[]) => any) {
      handlers.set(name, handler);
    },
    registerCommand() {},
    registerToolRenderer() {},
    getThinkingLevel: () => "medium",
    events: {
      emit() {},
      on(name: string, listener: (data: unknown) => void) {
        listeners.set(name, listener);
        return () => listeners.delete(name);
      },
    },
  };
  const theme = loadThemeFromPath(
    fileURLToPath(
      new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url),
    ),
  );
  const ctx = {
    mode: "tui",
    cwd: "/Users/example/project",
    model: { provider: "openai", id: "gpt-5.6-sol" },
    sessionManager: { getSessionId: () => "test-session" },
    getContextUsage: () => ({ percent: 42 }),
    ui: {
      theme,
      setWidget() {},
      setFooter(factory: typeof footerFactory) {
        footerFactory = factory;
      },
      setHiddenThinkingLabel() {},
      setWorkingMessage() {},
      setWorkingIndicator(value: { frames: string[] }) {
        frames = value.frames;
        spinnerInstalls++;
      },
    },
  };

  visualPolish(pi);
  handlers.get("session_start")?.({}, ctx);
  assert.ok(footerFactory);
  const footer = footerFactory({ requestRender() {} }, theme, {
    getGitBranch: () => "main",
    getExtensionStatuses: () => new Map([["cost", "$1.23"]]),
    onBranchChange: () => () => {},
  });
  try {
    assert.doesNotMatch(stripTerminalSequences(footer.render(80)[0]), /BUILD|PLAN|delegate|󰷪|/);
    listeners.get(EVENTS.readOnly)?.({ enabled: true });
    listeners.get(EVENTS.autoApprove)?.({ enabled: true });
    for (const width of [80, 160]) {
      assert.match(stripTerminalSequences(footer.render(width)[0]), /^󰷪  /);
    }
    handlers.get("agent_start")?.({}, ctx);
    assert.deepEqual(frames.map(stripTerminalSequences), ["", "", "", "", "", ""]);
    handlers.get("message_update")?.({ assistantMessageEvent: { type: "text_delta" } });
    handlers.get("thinking_level_select")?.({}, ctx);
    assert.equal(spinnerInstalls, 1, "status refreshes must not restart the animation");
    handlers.get("agent_settled")?.();
    handlers.get("agent_start")?.({}, ctx);
    assert.equal(spinnerInstalls, 2, "a new turn must install the spinner again");
  } finally {
    footer.dispose();
    handlers.get("session_shutdown")?.();
  }
});

test("footer routes detailed provider quotas to Context and keeps minimized context percentage-only", async () => {
  const { EVENTS } = await import("../lib/contracts/events.ts");
  const handlers = new Map<string, (...args: any[]) => any>();
  const messages: any[] = [];
  let footerFactory: any;
  const pi = {
    on(name: string, handler: (...args: any[]) => any) {
      handlers.set(name, handler);
    },
    registerCommand() {},
    registerToolRenderer() {},
    getThinkingLevel: () => "medium",
    events: {
      emit(name: string, payload: any) {
        if (name === EVENTS.providerUsage) messages.push(payload);
      },
      on() {
        return () => {};
      },
    },
  };
  const theme = loadThemeFromPath(
    fileURLToPath(
      new URL("../themes/catppuccin-neutral-mocha.json", import.meta.url),
    ),
  );
  const ctx = {
    mode: "tui",
    cwd: "/Users/example/project",
    model: { provider: "openai-codex", id: "gpt-5.6-sol" },
    sessionManager: { getSessionId: () => "test-session" },
    getContextUsage: () => ({ percent: 42 }),
    ui: {
      theme,
      setWidget() {},
      setFooter(factory: any) {
        footerFactory = factory;
      },
      setHiddenThinkingLabel() {},
    },
  };
  const statuses = new Map([
    [
      "pi-quotas-usage",
      "5h:74% left (↺in 3h) 7d:20% left (↺in 6d) credits:$12.00 used cap:OK",
    ],
    ["pi-quotas-token-status", "today: 20k tokens"],
    ["cost", "$1.23"],
  ]);
  const columns = Object.getOwnPropertyDescriptor(process.stdout, "columns");
  visualPolish(pi);
  handlers.get("session_start")?.({}, ctx);
  const footer = footerFactory({ requestRender() {} }, theme, {
    getGitBranch: () => "main",
    getExtensionStatuses: () => statuses,
    onBranchChange: () => () => {},
  });
  try {
    Object.defineProperty(process.stdout, "columns", {
      value: 200,
      configurable: true,
    });
    const full = stripTerminalSequences(footer.render(160)[0]);
    assert.match(full, /42% ctx.*80% quota used/);
    assert.doesNotMatch(full, /5h:|7d:|credits:|cap:|↺|today:/);
    assert.ok(visibleWidth(full) <= 160);
    await Promise.resolve();
    assert.deepEqual(messages.at(-1), {
      provider: "openai-codex",
      model: "gpt-5.6-sol",
      windows: [
        { label: "5h", usedPercent: 26, limited: false, detail: "5h:74% left (↺in 3h)" },
        { label: "7d", usedPercent: 80, limited: false, detail: "7d:20% left (↺in 6d)" },
      ],
      details: [
        "5h:74% left (↺in 3h)",
        "7d:20% left (↺in 6d)",
        "credits:$12.00 used",
        "cap:OK",
        "today: 20k tokens",
      ],
    });
    const messageCount = messages.length;
    Object.defineProperty(process.stdout, "columns", {
      value: 100,
      configurable: true,
    });
    const compact = stripTerminalSequences(footer.render(100)[0]);
    assert.match(compact, /42% ctx/);
    assert.match(compact, /80% quota used/);
    assert.doesNotMatch(compact, /5h:|7d:|credits:|cap:|↺|today:/);
    assert.ok(visibleWidth(compact) <= 100);
    await Promise.resolve();
    assert.equal(
      messages.length,
      messageCount,
      "resize must not cause an event/render loop",
    );
    statuses.set("pi-quotas-usage", "5h:70% left 7d:89% left credits:$500.00/$500.00 cap:REACHED !");
    const withFreeQuota = stripTerminalSequences(footer.render(100)[0]);
    assert.match(withFreeQuota, /30% quota used/);
    assert.doesNotMatch(withFreeQuota, /credits/);
    await Promise.resolve();
    assert.equal(messages.at(-1).usingCredits, undefined);
    assert.ok(!messages.at(-1).windows.some(({ label }: { label: string }) => label === "cap"));

    statuses.set("pi-quotas-usage", "5h:0% left 7d:69% left credits:$500.00/$500.00 cap:OK");
    const withCredits = stripTerminalSequences(footer.render(100)[0]);
    assert.match(withCredits, /\$500\.00 credits/);
    assert.doesNotMatch(withCredits, /quota/);
    await Promise.resolve();
    assert.equal(messages.at(-1).usingCredits, true);
    assert.ok(messages.at(-1).details.includes("5h:0% left"));

    Object.defineProperty(process.stdout, "columns", {
      value: 200,
      configurable: true,
    });
    ctx.model = { provider: "anthropic", id: "claude-sonnet-4-5" };
    assert.doesNotMatch(stripTerminalSequences(footer.render(160)[0]), /quota/);
    await Promise.resolve();
    assert.deepEqual(messages.at(-1), {
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      details: [],
      windows: [],
    });
    statuses.delete("pi-quotas-token-status");
    assert.doesNotMatch(
      stripTerminalSequences(footer.render(160)[0]),
      /quota/,
      "an unrelated token-status change must not relabel an old provider quota",
    );
    statuses.set("pi-quotas-usage", "5h:10% left 7d:40% left");
    statuses.delete("pi-quotas-token-status");
    assert.match(
      stripTerminalSequences(footer.render(160)[0]),
      /90% quota used/,
    );
    await Promise.resolve();
    assert.deepEqual(messages.at(-1).details, ["5h:10% left", "7d:40% left"]);

    const count = messages.length;
    statuses.set("pi-quotas-usage", "5h:5% left");
    footer.render(160);
    footer.dispose();
    await Promise.resolve();
    assert.equal(
      messages.length,
      count,
      "disposed footer must not publish stale data",
    );
  } finally {
    footer.dispose();
    handlers.get("session_shutdown")?.();
    if (columns) Object.defineProperty(process.stdout, "columns", columns);
    else Reflect.deleteProperty(process.stdout, "columns");
  }
});

test("subagent activity role names receive stable per-role colors", async () => {
  const roleTheme = {
    fg: (token: string, text: string) => `<${token}>${text}</${token}>`,
  };
  const rendered = colorizeSubagentRoles(
    "scout and oracle then worker",
    roleTheme,
  );
  assert.match(rendered, /<mdLink>scout<\/mdLink>/);
  assert.match(rendered, /<accent>oracle<\/accent>/);
  assert.match(rendered, /<success>worker<\/success>/);
});

test("extension registers supported UI hooks", async () => {
  const events: string[] = [];
  const commands: string[] = [];
  const renderers: unknown[] = [];
  const pi = {
    on(name: string) {
      events.push(name);
    },
    registerCommand(name: string) {
      commands.push(name);
    },
    registerToolRenderer(renderer: unknown) {
      renderers.push(renderer);
    },
    events: {
      on() {
        return () => {};
      },
    },
  };

  visualPolish(pi);
  assert.deepEqual(commands, ["reasoning-display", "appearance"]);
  assert.equal(renderers.length, 1);
  assert.deepEqual(events, [
    "message_end",
    "session_tree",
    "session_compact",
    "tool_execution_start",
    "tool_execution_end",
    "session_start",
    "agent_start",
    "message_update",
    "thinking_level_select",
    "agent_settled",
    "session_shutdown",
  ]);
});

test("working status keeps phase/level/time/interrupt on line one and grammar-correct counts on line two", async () => {
  const { ActivitySummary } = await import("../lib/visual-polish/activity.ts");
  const activity = new ActivitySummary();
  for (const id of ["1", "2"]) {
    activity.start({ toolCallId: id, toolName: "grep" });
    activity.end({ toolCallId: id, toolName: "grep" });
  }
  const theme = { fg: (_role: string, value: string) => value };
  const message = activityMessage(
    theme,
    activity.phase("Reasoning"),
    "medium",
    1623,
    false,
    activity.counts().join(" · "),
  );
  const lines = message.split("\n");
  assert.equal(lines[0], "Reasoning · medium · 1623s · esc interrupt");
  assert.equal(lines[1], "  2 searches");
  assert.doesNotMatch(lines[0], /search|operations/);
});

test("primary chat scrollbar swaps native colors and paints in a stable right gutter", () => {
  const track = (text: string) => `\x1b[31m${text}\x1b[39m`;
  const thumb = (text: string) => `\x1b[34m${text}\x1b[39m`;
  const chat = {
    render: (width: number) => Array(20).fill("x".repeat(width - 1) + "!"),
    invalidate() {},
  };
  const view = new ScrollView(chat, {
    primary: true,
    scrollbar: "auto",
    scrollbarTrackStyle: track,
    scrollbarThumbStyle: thumb,
  });
  const secondary = new ScrollView(chat, {
    scrollbarTrackStyle: track,
    scrollbarThumbStyle: thumb,
  });
  const dock = {
    render: (width: number) => ["d".repeat(width)],
    invalidate() {},
  };
  const root = new VStack([
    { component: view, basis: 0, grow: 1 },
    dock,
    { component: secondary, basis: 0 },
  ]);
  const render = () => renderLayoutFrame(root, 12, 8, () => {});
  const first = installChatScrollbar(root);
  const restore = installChatScrollbar(root);
  first(); // Stale cleanup must not uninstall the replacement.
  try {
    assert.equal(view.getContentWidth(12), 11);
    assert.equal(view.getContentWidth(1), 1);
    assert.equal(secondary.scrollbarTrackStyle, track);
    const hidden = render();
    assert.equal(
      getScrollbarGeometry(getScrollViewBox(hidden, view)!),
      undefined,
    );
    assert.match(stripTerminalSequences(hidden.lines[0]), /^x{10}! *$/);
    view.setScrollbarActive(true);
    for (const mode of ["auto", "always"] as const) {
      view.setScrollbar(mode);
      const frame = render();
      assert.equal(
        getScrollbarGeometry(getScrollViewBox(frame, view)!)?.column,
        11,
      );
      const chatLines = frame.lines.slice(0, 7);
      assert.ok(
        chatLines.every((line) =>
          /^x{10}![│┃█]$/.test(stripTerminalSequences(line)),
        ),
      );
      assert.ok(chatLines.some((line) => line.includes(thumb("│"))));
      assert.ok(chatLines.some((line) => line.includes(track("█"))));
      assert.equal(stripTerminalSequences(frame.lines[7]), "d".repeat(12));
    }
  } finally {
    restore();
  }
  view.setScrollbar("auto");
  view.setScrollbarActive(false);
  assert.equal(view.getContentWidth(12), 12);
  assert.equal(view.scrollbarTrackStyle, track);
  assert.equal(view.scrollbarThumbStyle, thumb);
});
