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

async function runQuestion(params: any, inputs: string[], width = 60): Promise<{ result: any; lines: string[]; options: any }> {
  const tool = registeredTool();
  let rendered: string[] = [];
  let customOptions: any;
  const result = await tool.execute("call-1", params, undefined, undefined, {
    mode: "tui",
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
  return { result, lines: rendered, options: customOptions };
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
  const { result, lines, options } = await runQuestion({
    questions: [{
      question: "Which implementation should we use?",
      header: "Approach",
      options: [
        { label: "Minimal", description: "Smallest durable change" },
        { label: "Rewrite", description: "Replace the subsystem" },
      ],
    }],
  }, ["\r", "\r"], 36);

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

test("escape cancels without inventing an answer", async () => {
  const { result } = await runQuestion({
    questions: [{
      question: "Continue?",
      header: "Confirm",
      options: [
        { label: "Yes", description: "Continue" },
        { label: "No", description: "Stop" },
      ],
    }],
  }, ["\u001b"]);

  assert.equal(result.details.cancelled, true);
  assert.deepEqual(result.details.answers[0].answers, []);
  assert.match(result.content[0].text, /cancelled/i);
});
