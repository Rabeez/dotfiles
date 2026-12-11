import assert from "node:assert/strict";
import test from "node:test";
import { getKeybindings, TuiAltScreen, type OverlayOptions } from "@earendil-works/pi-tui";
import questionExtension from "../extensions/question.ts";
import securityGuard from "../extensions/security-guard.ts";

function fullscreen() {
  const terminal = { columns: 80, rows: 24, write() {}, hideCursor() {}, showCursor() {} };
  const tui: any = new TuiAltScreen(terminal as any, false, undefined, { wheelScrollLines: 1 });
  const theme = { fg: (_: string, s: string) => s, bold: (s: string) => s };
  let overlay: ReturnType<typeof tui.showOverlay>;
  const ctx = {
    mode: "tui",
    hasUI: true,
    abort() {},
    ui: {
      custom(factory: any, { overlayOptions }: { overlayOptions: OverlayOptions }) {
        return new Promise((resolve) => {
          const component = factory(tui, theme, getKeybindings(), (value: unknown) => {
            overlay.hide();
            resolve(value);
          });
          overlay = tui.showOverlay(component, overlayOptions);
        });
      },
    },
  };
  const screen = () => tui.compositeOverlays([], terminal.columns, terminal.rows).join("\n") as string;
  const key = (data: string) => tui.handleTerminalInput(data);
  const wheel = (direction: "up" | "down", count = 1) => {
    const { row, col } = overlay.getBounds();
    // Terminals send the same SGR reports for wheel ticks and trackpad gestures.
    const report = `\x1b[<${direction === "up" ? 64 : 65};${col + 3};${row + 3}M`;
    for (let i = 0; i < count; i++) key(report);
  };
  return { ctx, screen, key, wheel };
}

test("fullscreen approval scrolls on wheel bursts without moving the default Deny action", async () => {
  let handler: any;
  securityGuard({ on(name: string, cb: any) { if (name === "tool_call") handler = cb; } });
  const { ctx, screen, wheel, key } = fullscreen();
  const decision = handler({ toolName: "bash", input: {
    command: `git reset --hard\n${"argument\n".repeat(40)}LAST-ARGUMENT`,
  } }, ctx);
  const first = screen();
  assert.match(first, /git reset --hard/);
  assert.doesNotMatch(first, /LAST-ARGUMENT/);
  wheel("down", 100);
  const last = screen();
  assert.match(last, /LAST-ARGUMENT/);
  assert.match(last, /\[Deny\]  Allow once/);
  wheel("up");
  assert.notEqual(screen(), last, "one reverse event leaves the boundary even after overscrolling");
  wheel("up", 100);
  assert.equal(screen(), first);
  key("\r");
  assert.equal((await decision).block, true);
});

test("fullscreen question wheel scrolls the prompt and review without changing the selected choice", async () => {
  let tool: any;
  questionExtension({ registerTool(value: any) { tool = value; } });
  const { ctx, screen, wheel, key } = fullscreen();
  const label = `First choice ${"long label ".repeat(180)}END-OF-ANSWER`;
  const decision = tool.execute("wheel", { questions: [{
    header: "Question", question: `START-OF-PROMPT\n${"context\n".repeat(40)}`,
    options: [{ label, description: "END-OF-DESCRIPTION" }, { label: "Second choice" }],
  }] }, undefined, undefined, ctx);
  const first = screen();
  assert.match(first, /START-OF-PROMPT/);
  wheel("down", 100);
  assert.match(screen(), /END-OF-DESCRIPTION/);
  assert.match(screen(), />1 \( \) First choice/);
  wheel("up", 100);
  assert.equal(screen(), first);
  key("\r");
  assert.match(screen(), /Review answers/);
  assert.doesNotMatch(screen(), /END-OF-ANSWER/);
  wheel("down", 100);
  assert.match(screen(), /END-OF-ANSWER/);
  assert.match(screen(), /Enter submit/);
  key("\r");
  assert.deepEqual((await decision).details.answers[0].answers, [label]);
});
