import assert from "node:assert/strict";
import test from "node:test";

import questionExtension, {
  answerLabels,
  formatAnswerContent,
  normalizeQuestions,
} from "../extensions/question.ts";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";

const theme = {
  bg: (_token: string, text: string) => text,
  bold: (text: string) => text,
  fg: (_token: string, text: string) => text,
};

function registeredTool(): any {
  let tool: any;
  questionExtension({ registerTool(value: any) { tool = value; } });
  return tool;
}

async function runQuestion(params: any, inputs: string[], width = 60): Promise<{ result: any; lines: string[]; options: any; abortCalls: number }> {
  const tool = registeredTool();
  let rendered: string[] = [];
  let customOptions: any;
  let abortCalls = 0;
  const result = await tool.execute("call-1", params, undefined, undefined, {
    mode: "tui",
    abort() { abortCalls++; },
    ui: {
      custom(factory: any, options: any) {
        customOptions = options;
        return new Promise((resolve) => {
          const component = factory({ requestRender() {} }, theme, {}, resolve);
          rendered = component.render(width);
          for (const input of inputs) component.handleInput(input);
        });
      },
    },
  });
  return { result, lines: rendered, options: customOptions, abortCalls };
}

test("question tool is model-only and sequential", () => {
  const tool = registeredTool();
  assert.equal(tool.name, "question");
  assert.equal(tool.exposure, "model-only");
  assert.equal(tool.executionMode, "sequential");
  assert.match(tool.promptGuidelines.join(" "), /recommended option first/i);
});

test("question input normalization trims values and preserves multiple choice", () => {
  const questions = normalizeQuestions([{
    question: "  Which scope? ",
    header: " Scope ",
    multiple: true,
    options: [
      { label: " API ", description: " Backend endpoints " },
      { label: " UI ", description: " User interface " },
    ],
  }]);
  assert.deepEqual(questions, [{
    question: "Which scope?",
    header: "Scope",
    multiple: true,
    options: [
      { label: "API", description: "Backend endpoints" },
      { label: "UI", description: "User interface" },
    ],
  }]);
  assert.deepEqual(answerLabels(questions[0], { indices: new Set([0]), custom: "Docs" }), ["API", "Docs"]);
});

test("single-choice UI returns a structured answer and renders responsively", async () => {
  const { result, lines, options, abortCalls } = await runQuestion({
    questions: [{
      question: "Which implementation should we use?",
      header: "Approach",
      options: [
        { label: "Minimal", description: "Smallest durable change" },
        { label: "Rewrite", description: "Replace the subsystem" },
      ],
    }],
  }, ["\r", "\r"], 36);

  assert.equal(abortCalls, 0);
  assert.equal(options.overlay, true);
  assert.deepEqual(options.blocked, { kind: "question", message: "Approach" });
  assert.ok(lines.every((line) => visibleWidth(line) === 36));
  const plain = lines.map(stripTerminalSequences);
  assert.equal(plain[0], `╭${"─".repeat(34)}╮`);
  assert.equal(plain.at(-1), `╰${"─".repeat(34)}╯`);
  assert.ok(plain.slice(1, -1).every((line) => line.startsWith("│") && line.endsWith("│")));
  assert.deepEqual(result.details, {
    cancelled: false,
    answers: [{
      question: "Which implementation should we use?",
      header: "Approach",
      answers: ["Minimal"],
      custom: false,
    }],
  });
  assert.equal(result.content[0].text, "Approach: Minimal");
});

test("question frame recalculates all four borders after a resize", async () => {
  const tool = registeredTool();
  let widths: number[][] = [];
  await tool.execute("call-1", {
    questions: [{
      question: "Which implementation should wrap correctly at every width?",
      header: "Layout",
      options: [
        { label: "Responsive", description: "Reflow the complete framed content" },
        { label: "Fixed", description: "Keep the initial width" },
      ],
    }],
  }, undefined, undefined, {
    mode: "tui",
    abort() {},
    ui: {
      custom(factory: any) {
        return new Promise((resolve) => {
          const component = factory({ requestRender() {} }, theme, {}, resolve);
          widths = [component.render(36), component.render(24)].map((lines: string[]) => lines.map(visibleWidth));
          component.handleInput("\u001b");
        });
      },
    },
  });
  assert.ok(widths[0].every((width) => width === 36));
  assert.ok(widths[1].every((width) => width === 24));
});

test("long question, labels and descriptions scroll without hiding keyboard selection", async () => {
  const option = (i: number) => ({ label: `Option ${i} ${"long label ".repeat(20)}`, description: `${"description ".repeat(60)}END-${i}` });
  const terminal = { rows: 24 };
  const result = await registeredTool().execute("overflow", {
    questions: [{ question: `START ${"long prompt ".repeat(200)}PROMPT-END`, header: "Scenario", options: [1, 2, 3, 4, 5].map(option) }],
  }, undefined, undefined, {
    mode: "tui",
    abort() { assert.fail("rendering should not cancel the question"); },
    ui: {
      custom(factory: any) {
        return new Promise((resolve) => {
          const component = factory({ terminal, requestRender() {} }, theme, {}, resolve);
          function screen(width: number) {
            const lines: string[] = component.render(width);
            assert.ok(lines.length <= terminal.rows);
            assert.ok(lines.every((line) => visibleWidth(line) <= width));
            return lines.join("\n");
          }
          const first = screen(52);
          assert.match(first, /START/);
          assert.match(first, />1 \( \) Option 1/);
          component.handleInput("\u001b[6~"); // Page Down
          assert.doesNotMatch(screen(52), /START/);
          assert.match(screen(52), />1 \( \) Option 1/);
          terminal.rows = 7;
          assert.match(screen(52), />1 \( \) Option 1/); // height-only resize invalidates render cache
          for (let i = 0; i < 4; i++) {
            component.handleInput("\u001b[B");
            assert.match(screen(32), new RegExp(`>${i + 2} \\( \\) Option ${i + 2}`));
          }
          component.handleInput("\u001b[F"); // End reaches the full focused option description
          assert.match(screen(32), /END-5/);
          assert.match(screen(32), />5 \( \) Option 5/);
          component.handleInput("\u001b[H");
          assert.match(screen(32), /START/);
          component.handleInput("\r");
          assert.match(screen(32), /Review answers/);
          component.handleInput("\r");
        });
      },
    },
  });
  assert.deepEqual(result.details.answers[0].answers, [option(5).label.trim()]);
});

test("a multiline custom answer keeps the cursor visible in a short dialog", async () => {
  const terminal = { rows: 5 };
  const result = await registeredTool().execute("custom-overflow", {
    questions: [{ question: "Choose", header: "Choice", options: [{ label: "A" }, { label: "B" }] }],
  }, undefined, undefined, {
    mode: "tui",
    abort() { assert.fail("custom editing should not cancel the question"); },
    ui: {
      custom(factory: any) {
        return new Promise((resolve) => {
          const component = factory({ terminal, requestRender() {} }, theme, {}, resolve);
          component.focused = true;
          component.handleInput("\u001b[B");
          component.handleInput("\u001b[B");
          component.handleInput("\r");
          for (let i = 0; i < 20; i++) {
            component.handleInput("x");
            component.handleInput("\n"); // Ctrl-J inserts a newline
          }
          for (const char of "LAST-LINE") component.handleInput(char);
          const lines: string[] = component.render(32);
          assert.ok(lines.length <= terminal.rows);
          assert.match(lines.join("\n"), /LAST-LINE/);
          assert.match(lines.join("\n"), /Enter save/);
          component.handleInput("\r");
          component.handleInput("\r");
        });
      },
    },
  });
  assert.match(result.details.answers[0].answers[0], /LAST-LINE$/);
});

test("multi-choice UI toggles several answers before review", async () => {
  const { result } = await runQuestion({
    questions: [{
      question: "Which areas should change?",
      header: "Areas",
      multiple: true,
      options: [
        { label: "UI", description: "Interactive display" },
        { label: "Tests", description: "Regression coverage" },
      ],
    }],
  }, [" ", "\u001b[B", " ", "\r", "\r"]);

  assert.deepEqual(result.details.answers[0].answers, ["UI", "Tests"]);
  assert.equal(formatAnswerContent(result.details.answers), "Areas: UI, Tests");
});

test("custom answers use the inline editor", async () => {
  const inputs = ["\u001b[B", "\u001b[B", "\r", ..."Something else", "\r", "\r"];
  const { result } = await runQuestion({
    questions: [{
      question: "Which approach?",
      header: "Approach",
      options: [
        { label: "A", description: "First" },
        { label: "B", description: "Second" },
      ],
    }],
  }, inputs);

  assert.deepEqual(result.details.answers[0].answers, ["Something else"]);
  assert.equal(result.details.answers[0].custom, true);
});

test("escape cancels and halts exactly once without inventing an answer", async () => {
  const { result, abortCalls } = await runQuestion({
    questions: [{
      question: "Continue?",
      header: "Confirm",
      options: [
        { label: "Yes", description: "Continue" },
        { label: "No", description: "Stop" },
      ],
    }],
  }, ["\u001b", "\u001b"]);

  assert.equal(abortCalls, 1);
  assert.equal(result.details.cancelled, true);
  assert.equal(result.details.halted, true);
  assert.deepEqual(result.details.answers[0].answers, []);
  assert.match(result.content[0].text, /cancelled.*halted.*waiting/i);
});


test("Esc from custom-answer editing goes back without halting", async () => {
  const { result, abortCalls } = await runQuestion({
    questions: [{ question: "Choose", header: "Choice", options: [{ label: "A" }, { label: "B" }] }],
  }, ["\u001b[B", "\u001b[B", "\r", "\u001b", "\u001b[A", "\u001b[A", "\r", "\r"]);
  assert.equal(result.details.cancelled, false);
  assert.equal(abortCalls, 0);
  assert.deepEqual(result.details.answers[0].answers, ["A"]);
});

test("cancelling review halts and doesn't submit partial answers as content", async () => {
  const { result, abortCalls } = await runQuestion({
    questions: [{ question: "Choose", header: "Choice", options: [{ label: "A" }, { label: "B" }] }],
  }, ["\r", "\u001b", "\r"]);
  assert.equal(result.details.halted, true);
  assert.equal(abortCalls, 1);
  assert.doesNotMatch(result.content[0].text, /Choice: A/);
});

test("native UI dismissal without a result also halts the run", async () => {
  let abortCalls = 0;
  const result = await registeredTool().execute("dismissed", {
    questions: [{ question: "Choose", header: "Choice", options: [{ label: "A" }, { label: "B" }] }],
  }, undefined, undefined, { mode: "tui", abort() { abortCalls++; }, ui: { custom: async () => undefined } });
  assert.equal(abortCalls, 1);
  assert.deepEqual(result.details, { cancelled: true, halted: true, answers: [] });
});

test("invalid parameters and headless mode are not user cancellation aborts", async () => {
  let abortCalls = 0;
  const ctx = { mode: "tui", abort() { abortCalls++; }, ui: { custom() { throw new Error("must not open"); } } };
  const invalid = await registeredTool().execute("bad", { questions: [] }, undefined, undefined, ctx);
  assert.match(invalid.content[0].text, /^Error:/);
  const headless = await registeredTool().execute("rpc", {}, undefined, undefined, { ...ctx, mode: "rpc" });
  assert.match(headless.content[0].text, /interactive mode/);
  assert.equal(abortCalls, 0);
});
