import {
  Editor,
  type EditorTheme,
  Key,
  matchesKey,
  Text,
  truncateToWidth,
  visibleWidth,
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
      const result = await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: any) => {
        let current = 0;
        let cursor = 0;
        let editingCustom = false;
        let inputError = "";
        let cachedLines: string[] | undefined;
        let cachedWidth: number | undefined;
        const stored = questions.map<StoredAnswer>(() => ({ indices: new Set<number>() }));

        const editorTheme: EditorTheme = {
          borderColor: (text) => theme.fg("accent", text),
          selectList: {
            selectedPrefix: (text) => theme.fg("accent", text),
            selectedText: (text) => theme.fg("accent", text),
            description: (text) => theme.fg("muted", text),
            scrollInfo: (text) => theme.fg("dim", text),
            noMatch: (text) => theme.fg("warning", text),
          },
        };
        const editor = new Editor(tui, editorTheme);

        function refresh(): void {
          cachedLines = undefined;
          cachedWidth = undefined;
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

        function advance(): void {
          current = Math.min(current + 1, questions.length);
          cursor = 0;
          refresh();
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

        function handleInput(data: string): void {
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
            done(serialized(true));
            return;
          }

          const totalTabs = questions.length + 1;
          if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
            current = (current + 1) % totalTabs;
            cursor = 0;
            refresh();
            return;
          }
          if (matchesKey(data, Key.shift("tab")) || matchesKey(data, Key.left)) {
            current = (current - 1 + totalTabs) % totalTabs;
            cursor = 0;
            refresh();
            return;
          }

          if (current === questions.length) {
            if (matchesKey(data, Key.enter) && allAnswered()) done(serialized(false));
            return;
          }

          const options = optionsFor();
          if (matchesKey(data, Key.up)) {
            cursor = Math.max(0, cursor - 1);
            refresh();
            return;
          }
          if (matchesKey(data, Key.down)) {
            cursor = Math.min(options.length - 1, cursor + 1);
            refresh();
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
          if (cachedLines && cachedWidth === width) return cachedLines;
          const renderWidth = Math.max(3, Math.floor(width));
          const innerWidth = renderWidth - 2;
          const lines: string[] = [];

          function addWrapped(text: string, prefix = ""): void {
            const available = Math.max(1, innerWidth - visibleWidth(prefix));
            const wrapped = wrapTextWithAnsi(text, available);
            for (let index = 0; index < wrapped.length; index++) {
              lines.push(`${index === 0 ? prefix : " ".repeat(visibleWidth(prefix))}${wrapped[index]}`);
            }
          }

          const tabs = questions.map((question, index) => {
            const answered = valuesFor(index).length > 0;
            const label = `${answered ? "●" : "○"} ${question.header}`;
            return index === current ? theme.bg("selectedBg", theme.fg("text", ` ${label} `)) : theme.fg(answered ? "success" : "muted", label);
          });
          const review = current === questions.length
            ? theme.bg("selectedBg", theme.fg("text", " Review "))
            : theme.fg(allAnswered() ? "success" : "dim", "Review");
          addWrapped([...tabs, review].join(theme.fg("dim", "  ")), " ");
          lines.push("");

          if (current === questions.length) {
            addWrapped(theme.bold(theme.fg("accent", "Review answers")), " ");
            lines.push("");
            questions.forEach((question, index) => {
              const values = valuesFor(index);
              addWrapped(theme.fg("muted", `${question.header}: `) + theme.fg(values.length ? "text" : "warning", values.join(", ") || "Unanswered"), " ");
            });
            lines.push("");
            addWrapped(theme.fg(allAnswered() ? "success" : "warning", allAnswered() ? "Press Enter to submit" : "Answer every question before submitting"), " ");
          } else {
            const question = questions[current];
            addWrapped(theme.fg("text", question.question), " ");
            lines.push("");
            optionsFor().forEach((option, index) => {
              const active = index === cursor;
              const chosen = option.custom
                ? Boolean(stored[current].custom)
                : stored[current].indices.has(option.optionIndex!);
              const marker = question.multiple ? `[${chosen ? "x" : " "}]` : `(${chosen ? "●" : " "})`;
              const prefix = active ? theme.fg("accent", "> ") : "  ";
              const label = option.custom && stored[current].custom ? `${option.label}: ${stored[current].custom}` : option.label;
              addWrapped(theme.fg(active ? "accent" : "text", `${marker} ${label}`), prefix);
              if (option.description) addWrapped(theme.fg("muted", option.description), "      ");
            });

            if (editingCustom) {
              lines.push("");
              addWrapped(theme.fg("muted", "Your answer:"), " ");
              for (const line of editor.render(Math.max(1, innerWidth - 1))) lines.push(` ${line}`);
              if (inputError) addWrapped(theme.fg("warning", inputError), " ");
            }
          }

          lines.push("");
          const help = editingCustom
            ? "Enter submit · Esc back"
            : current === questions.length
              ? "Enter submit · ←/Shift-Tab back · Esc cancel"
              : questions[current].multiple
                ? "↑↓ move · Space toggle/edit · Enter continue · Tab/←→ questions · Esc cancel"
                : "↑↓ move · Enter select · Tab/←→ questions · Esc cancel";
          addWrapped(theme.fg("dim", help), " ");
          const border = (text: string) => theme.fg("accent", text);
          const row = (content: string) => {
            const fitted = truncateToWidth(content, innerWidth, "");
            return `${border("│")}${fitted}${" ".repeat(Math.max(0, innerWidth - visibleWidth(fitted)))}${border("│")}`;
          };
          cachedLines = [
            border(`╭${"─".repeat(innerWidth)}╮`),
            ...lines.map(row),
            border(`╰${"─".repeat(innerWidth)}╯`),
          ];
          cachedWidth = width;
          return cachedLines;
        }

        return {
          render,
          handleInput,
          invalidate: () => {
            cachedLines = undefined;
            cachedWidth = undefined;
          },
        };
      }, {
        // Custom overlays are not classified as blocking unless explicitly
        // annotated. This drives Rex's native question indicator and alerts.
        blocked: {
          kind: "question",
          message: questions.length === 1 ? questions[0].header.split(/\r?\n/, 1)[0] : `Answer ${questions.length} questions`,
        },
        overlay: true,
        overlayOptions: { width: "80%", maxHeight: "80%", anchor: "center", margin: 1 },
      }) as QuestionResult;

      if (result.cancelled) {
        return { content: [{ type: "text", text: "User cancelled the question" }], details: result };
      }
      return { content: [{ type: "text", text: formatAnswerContent(result.answers) }], details: result };
    },

    renderCall(args: any, theme: any) {
      const questions = normalizeQuestions(args?.questions);
      const label = questions.length === 1 ? questions[0].header : `${questions.length} questions`;
      return new Text(theme.fg("toolTitle", theme.bold("question ")) + theme.fg("muted", label), 0, 0);
    },

    renderResult(result: any, _options: any, theme: any) {
      const details = result?.details as QuestionResult | undefined;
      if (!details) return new Text(String(result?.content?.[0]?.text ?? ""), 0, 0);
      if (details.cancelled) return new Text(theme.fg("warning", "Cancelled"), 0, 0);
      const lines = details.answers.map((answer) => `${theme.fg("success", "✓ ")}${theme.fg("accent", `${answer.header}: `)}${answer.answers.join(", ")}`);
      return new Text(lines.join("\n"), 0, 0);
    },
  });
}
