import { UI_COLORS } from "../lib/visual-polish/colors.ts";
import { detailScroll, lineWindow, promptFrame, promptOverlay, promptText } from "../lib/prompt-layout.ts";
import {
  CURSOR_MARKER,
  Editor,
  type EditorTheme,
  type TuiMouseEvent,
  Key,
  matchesKey,
  Text,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

export interface QuestionOption {
  label: string;
  description?: string;
}

export interface QuestionInput {
  question: string;
  header: string;
  options: QuestionOption[];
  multiple?: boolean;
}

export interface NormalizedQuestion extends QuestionInput {
  multiple: boolean;
}

export interface QuestionAnswer {
  question: string;
  header: string;
  answers: string[];
  custom: boolean;
}

export interface QuestionResult {
  answers: QuestionAnswer[];
  cancelled: boolean;
  halted?: boolean;
}

export interface StoredAnswer {
  indices: Set<number>;
  custom?: string;
}

interface DisplayOption extends QuestionOption {
  optionIndex?: number;
  custom?: boolean;
}

const QuestionSchema = {
  type: "object",
  properties: {
    question: { type: "string", description: "The complete question to ask" },
    header: { type: "string", maxLength: 30, description: "A short label for the question (30 characters or fewer)" },
    options: {
      type: "array",
      minItems: 2,
      maxItems: 5,
      description: "Available answers. Put the recommended option first.",
      items: {
        type: "object",
        properties: {
          label: { type: "string", description: "Concise option label" },
          description: { type: "string", description: "What choosing this option means" },
        },
        required: ["label"],
        additionalProperties: false,
      },
    },
    multiple: { type: "boolean", description: "Allow more than one answer" },
  },
  required: ["question", "header", "options"],
  additionalProperties: false,
};

const ParametersSchema = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      minItems: 1,
      description: "Questions to present together",
      items: QuestionSchema,
    },
    custom: {
      type: "boolean",
      description: "Allow a custom written answer. Defaults to true.",
    },
  },
  required: ["questions"],
  additionalProperties: false,
};

export function normalizeQuestions(value: unknown): NormalizedQuestion[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const question = entry as Record<string, unknown>;
    const prompt = typeof question.question === "string" ? question.question.trim() : "";
    const header = typeof question.header === "string" ? question.header.trim() : "";
    if (!prompt || !header || !Array.isArray(question.options)) return [];

    const options = question.options.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const option = entry as Record<string, unknown>;
      const label = typeof option.label === "string" ? option.label.trim() : "";
      if (!label) return [];
      const description = typeof option.description === "string" ? option.description.trim() : "";
      return [{ label, ...(description ? { description } : {}) }];
    });
    if (options.length < 2) return [];
    return [{ question: prompt, header, options, multiple: question.multiple === true }];
  });
}

export function answerLabels(question: NormalizedQuestion, answer: StoredAnswer): string[] {
  const labels = [...answer.indices]
    .sort((a, b) => a - b)
    .flatMap((index) => question.options[index]?.label ? [question.options[index].label] : []);
  if (answer.custom) labels.push(answer.custom);
  return labels;
}

export function formatAnswerContent(answers: QuestionAnswer[]): string {
  return answers.map((answer) => `${answer.header}: ${answer.answers.join(", ")}`).join("\n");
}

function errorResult(message: string): { content: Array<{ type: "text"; text: string }>; details: QuestionResult } {
  return {
    content: [{ type: "text", text: message }],
    details: { answers: [], cancelled: true },
  };
}

export default function questionExtension(pi: any): void {
  pi.registerTool({
    name: "question",
    label: "Question",
    description: "Ask the user one or more focused questions using an interactive option picker.",
    promptSnippet: "Ask focused user questions with selectable answers when a decision is required",
    promptGuidelines: [
      "Use question only when user input is genuinely needed to continue safely or choose between meaningful alternatives.",
      "Keep headers under 30 characters, provide two to five concise options, and put the recommended option first.",
      "Use multiple only when choices can be combined. Do not add an Other option; the UI adds custom input automatically.",
      "Cancelling the question halts the current run. Wait for the user's next message; do not re-ask or continue the old premise.",
    ],
    parameters: ParametersSchema,
    exposure: "model-only",
    executionMode: "sequential",

    async execute(_toolCallId: string, params: any, _signal: AbortSignal | undefined, _onUpdate: any, ctx: any) {
      if (ctx?.mode !== "tui") return errorResult("Error: question UI is available only in interactive mode");

      const questions = normalizeQuestions(params?.questions);
      if (questions.length === 0 || questions.length !== params.questions.length) {
        return errorResult("Error: every question needs a header, prompt, and at least two options");
      }

      const allowCustom = params.custom !== false;
      let haltRequested = false;
      const haltRun = () => {
        if (haltRequested) return;
        haltRequested = true;
        // Public synchronous control hook. In TUI mode this also restores queued
        // steering/follow-ups to the editor before aborting; never await idle
        // from inside the tool whose completion is needed to reach idle.
        ctx.abort();
      };
      const result = await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: any) => {
        let current = 0;
        let cursor = 0;
        let editingCustom = false;
        let inputError = "";
        let cachedLines: string[] | undefined;
        let cachedWidth: number | undefined;
        let cachedRows: number | undefined;
        let detailTop = 0;
        let detailRows = 0;
        let detailMaxTop = 0;
        let detailContent: { width: number; lines: string[]; choiceStart: number } | undefined;
        let revealChoice = false;
        let finished = false;
        const stored = questions.map<StoredAnswer>(() => ({ indices: new Set<number>() }));

        const editorTheme: EditorTheme = {
          borderColor: (text) => theme.fg(UI_COLORS.primary, text),
          selectList: {
            selectedPrefix: (text) => theme.fg(UI_COLORS.secondary, text),
            selectedText: (text) => theme.fg(UI_COLORS.secondary, text),
            description: (text) => theme.fg(UI_COLORS.muted, text),
            scrollInfo: (text) => theme.fg(UI_COLORS.subtle, text),
            noMatch: (text) => theme.fg(UI_COLORS.warning, text),
          },
        };
        const editor = new Editor(tui, editorTheme);

        function invalidate(): void {
          cachedLines = undefined;
        }

        function refresh(): void {
          detailContent = undefined;
          invalidate();
          tui.requestRender();
        }

        function optionsFor(index = current): DisplayOption[] {
          if (index >= questions.length) return [];
          const options: DisplayOption[] = questions[index].options.map((option, optionIndex) => ({ ...option, optionIndex }));
          if (allowCustom) options.push({ label: "Type your own answer", custom: true });
          return options;
        }

        function valuesFor(index: number): string[] {
          return answerLabels(questions[index], stored[index]);
        }

        function allAnswered(): boolean {
          return questions.every((_question, index) => valuesFor(index).length > 0);
        }

        function serialized(cancelled: boolean): QuestionResult {
          return {
            cancelled,
            answers: questions.map((question, index) => ({
              question: question.question,
              header: question.header,
              answers: valuesFor(index),
              custom: Boolean(stored[index].custom),
            })),
          };
        }

        function finish(result: QuestionResult): void {
          if (finished) return;
          finished = true;
          done(result);
          // Stop in the same key event, not after an agent-visible cancellation
          // result has given the model another opportunity to continue.
          if (result.cancelled) haltRun();
        }

        function goTo(index: number): void {
          current = index;
          cursor = 0;
          detailTop = 0;
          revealChoice = false;
          refresh();
        }

        function advance(): void {
          goTo(Math.min(current + 1, questions.length));
        }

        function openCustom(): void {
          editingCustom = true;
          inputError = "";
          editor.setText(stored[current].custom ?? "");
          refresh();
        }

        editor.onSubmit = (value) => {
          const answer = value.trim();
          if (!answer) {
            inputError = "Enter an answer before continuing";
            refresh();
            return;
          }
          if (!questions[current].multiple) stored[current].indices.clear();
          stored[current].custom = answer;
          editingCustom = false;
          inputError = "";
          editor.setText("");
          if (!questions[current].multiple) advance();
          else refresh();
        };

        function selectSingle(option: DisplayOption): void {
          if (option.custom) {
            openCustom();
            return;
          }
          stored[current].indices = new Set([option.optionIndex!]);
          delete stored[current].custom;
          advance();
        }

        function toggleMultiple(option: DisplayOption): void {
          if (option.custom) {
            openCustom();
            return;
          }
          const index = option.optionIndex!;
          if (stored[current].indices.has(index)) stored[current].indices.delete(index);
          else stored[current].indices.add(index);
          refresh();
        }

        function handleMouse(event: TuiMouseEvent) {
          if (event.type !== "wheel") return;
          const next = Math.max(0, Math.min(detailMaxTop, detailTop + (event.wheelDelta ?? 0)));
          const changed = !finished && !editingCustom && next !== detailTop;
          if (changed) {
            detailTop = next;
            revealChoice = false;
            invalidate();
          }
          return { handled: true, render: changed };
        }

        function handleInput(data: string): void {
          if (finished) return;
          if (editingCustom) {
            if (matchesKey(data, Key.escape)) {
              editingCustom = false;
              inputError = "";
              editor.setText("");
              refresh();
              return;
            }
            editor.handleInput(data);
            refresh();
            return;
          }

          if (matchesKey(data, Key.escape)) {
            finish(serialized(true));
            return;
          }

          const totalTabs = questions.length + 1;
          if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
            goTo((current + 1) % totalTabs);
            return;
          }
          if (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left)) {
            goTo((current - 1 + totalTabs) % totalTabs);
            return;
          }

          const delta = detailScroll(data, detailRows);
          if (delta !== undefined) {
            revealChoice = false;
            detailTop = Number.isFinite(delta) ? detailTop + delta : delta;
            refresh();
            return;
          }

          if (current === questions.length) {
            if (matchesKey(data, Key.enter) && allAnswered()) finish(serialized(false));
            return;
          }

          const options = optionsFor();
          if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
            const next = Math.max(0, Math.min(options.length - 1, cursor + (matchesKey(data, Key.up) ? -1 : 1)));
            if (next !== cursor) {
              cursor = next;
              revealChoice = true;
              refresh();
            }
            return;
          }

          const selected = options[cursor];
          if (!selected) return;
          if (questions[current].multiple && matchesKey(data, Key.space)) {
            toggleMultiple(selected);
            return;
          }
          if (matchesKey(data, Key.enter)) {
            if (questions[current].multiple) {
              if (selected.custom && !stored[current].custom) openCustom();
              else if (valuesFor(current).length > 0) advance();
            } else {
              selectSingle(selected);
            }
          }
        }

        function render(width: number): string[] {
          const rows: number = tui.terminal?.rows ?? 24;
          if (cachedLines && cachedWidth === width && cachedRows === rows) return cachedLines;
          const reviewing = current === questions.length;
          const question = questions[current];
          const border = (line: string) => theme.fg(UI_COLORS.primary, line);
          const frame = promptFrame(width, rows, editingCustom ? 1 : 2, border);
          const title = reviewing ? "Review answers"
            : editingCustom ? "Your answer"
              : `${current + 1}/${questions.length}  ${promptText(question.header).replaceAll("\n", " ")}`;
          const heading = theme.bold(border(title));
          const muted = (line: string) => theme.fg(UI_COLORS.subtle, line);
          const wrap = (text: string) => wrapTextWithAnsi(promptText(text), frame.innerWidth);
          let body: string[];
          let footer: string[];

          if (editingCustom) {
            // The editor budgets against terminal height, not the dialog. Keep its
            // cursor in view even when the dialog has room for only one input row.
            const editorLines = editor.render(frame.innerWidth).slice(1, -1);
            const cursorLine = editorLines.findIndex((line) => line.includes(CURSOR_MARKER));
            body = lineWindow(editorLines, frame.bodyRows, Math.max(0, cursorLine - frame.bodyRows + 1)).lines;
            footer = [inputError ? theme.fg(UI_COLORS.warning, inputError) : muted("Enter save · Esc back")];
          } else {
            const options = reviewing ? [] : optionsFor();
            const labels = options.map((option, index) => {
              const active = index === cursor;
              const chosen = option.custom ? Boolean(stored[current].custom) : stored[current].indices.has(option.optionIndex!);
              const marker = question.multiple ? `[${chosen ? "x" : " "}]` : `(${chosen ? "●" : " "})`;
              const label = promptText(option.label).replaceAll("\n", " ↵ ");
              return theme.fg(active ? "accent" : "text", `${active ? ">" : " "}${index + 1} ${marker} ${label}`);
            });
            // Reuse wrapped text during rapid wheel events; only the viewport moves.
            if (detailContent?.width !== frame.innerWidth) {
              const lines = reviewing
                ? questions.flatMap((item, index) => wrap(`${item.header}: ${valuesFor(index).join(", ") || "Unanswered"}`))
                : wrap(question.question);
              const choiceStart = lines.length + 1;
              if (!reviewing) {
                const selected = options[cursor];
                const label = selected.custom && stored[current].custom
                  ? `${selected.label}: ${stored[current].custom}` : selected.label;
                lines.push("", ...wrap(`Choice ${cursor + 1}: ${label}`));
                if (selected.description) lines.push(...wrap(selected.description));
              }
              detailContent = { width: frame.innerWidth, lines, choiceStart };
            }
            const choiceRows = Math.min(labels.length, Math.ceil(frame.bodyRows / 2));
            detailRows = frame.bodyRows - choiceRows;
            const view = lineWindow(detailContent.lines, detailRows, revealChoice ? detailContent.choiceStart : detailTop);
            detailMaxTop = view.maxTop;
            if (detailRows > 0) {
              detailTop = view.top;
              revealChoice = false;
            }
            const choices = lineWindow(labels, choiceRows, cursor - Math.floor(choiceRows / 2));
            body = [...view.lines, ...choices.lines];
            const action = reviewing ? (allAnswered() ? "Enter submit" : "Answer all questions first")
              : question.multiple ? "↑↓ choice · Space toggle · Enter next" : "↑↓ choice · Enter select";
            footer = [muted(`${action} · Esc cancel`), muted(`${view.position} · PgUp/PgDn details · Tab ${reviewing ? "questions" : "next tab"}`)];
          }

          cachedRows = rows;
          cachedWidth = width;
          cachedLines = frame.render(heading, body, footer);
          return cachedLines;
        }

        return {
          get focused() { return editor.focused; },
          set focused(value: boolean) { editor.focused = value; },
          render,
          handleInput,
          handleMouse,
          invalidate,
        };
      }, {
        // Custom overlays are not classified as blocking unless explicitly
        // annotated. This drives Rex's native question indicator and alerts.
        blocked: {
          kind: "question",
          message: questions.length === 1 ? questions[0].header.split(/\r?\n/, 1)[0] : `Answer ${questions.length} questions`,
        },
        overlay: true,
        overlayOptions: promptOverlay,
      }) as QuestionResult | undefined;

      if (!result || result.cancelled) {
        // Native dismissal can resolve without our keyboard handler running.
        haltRun();
        return {
          content: [{ type: "text", text: "Question cancelled. Agent halted; waiting for your next message." }],
          details: { answers: result?.answers ?? [], cancelled: true, halted: true } satisfies QuestionResult,
        };
      }
      return { content: [{ type: "text", text: formatAnswerContent(result.answers) }], details: result };
    },

    renderCall(args: any, theme: any) {
      const questions = normalizeQuestions(args?.questions);
      const label = questions.length === 1 ? questions[0].header : `${questions.length} questions`;
      return new Text(theme.fg(UI_COLORS.heading, theme.bold("question ")) + theme.fg(UI_COLORS.muted, label), 0, 0);
    },

    renderResult(result: any, _options: any, theme: any) {
      const details = result?.details as QuestionResult | undefined;
      if (!details) return new Text(String(result?.content?.[0]?.text ?? ""), 0, 0);
      if (details.cancelled) return new Text(theme.fg(UI_COLORS.warning, details.halted ? "Cancelled · agent halted · waiting for you" : "Cancelled"), 0, 0);
      const lines = details.answers.map((answer) => `${theme.fg(UI_COLORS.success, "✓ ")}${theme.fg(UI_COLORS.primary, `${answer.header}: `)}${answer.answers.join(", ")}`);
      return new Text(lines.join("\n"), 0, 0);
    },
  });
}
