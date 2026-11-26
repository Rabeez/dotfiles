import { CustomEditor } from "@earendil-works/pi-coding-agent";
import type {
  EditorTheme,
  KeybindingsManager,
  TUI,
} from "@earendil-works/pi-tui";
import { Key, getKeybindings, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { EVENTS } from "../lib/contracts/events.ts";

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
const FILE_MENTION = /(^|[\s([{<`])(@"[^"\n]+"|@[^\s)\]}>`,;!?]+)/g;

interface SemanticTheme {
  bg(token: string, text: string): string;
  bold(text: string): string;
  fg(token: string, text: string): string;
}

interface TextSegment {
  ansi: boolean;
  value: string;
  start: number;
  end: number;
}

function renderedSegments(line: string): { plain: string; segments: TextSegment[] } {
  const segments: TextSegment[] = [];
  let rawOffset = 0;
  let plainOffset = 0;
  let plain = "";

  for (const match of line.matchAll(ANSI)) {
    const matchOffset = match.index ?? 0;
    if (matchOffset > rawOffset) {
      const value = line.slice(rawOffset, matchOffset);
      segments.push({ ansi: false, value, start: plainOffset, end: plainOffset + value.length });
      plain += value;
      plainOffset += value.length;
    }
    segments.push({ ansi: true, value: match[0], start: plainOffset, end: plainOffset });
    rawOffset = matchOffset + match[0].length;
  }

  if (rawOffset < line.length) {
    const value = line.slice(rawOffset);
    segments.push({ ansi: false, value, start: plainOffset, end: plainOffset + value.length });
    plain += value;
  }
  return { plain, segments };
}

export function styleFileMentions(line: string, style: (text: string) => string): string {
  const { plain, segments } = renderedSegments(line);
  const spans: Array<{ start: number; end: number }> = [];
  for (const match of plain.matchAll(FILE_MENTION)) {
    const boundaryLength = match[1]?.length ?? 0;
    const start = (match.index ?? 0) + boundaryLength;
    spans.push({ start, end: start + match[2].length });
  }
  if (spans.length === 0) return line;

  return segments.map((segment) => {
    if (segment.ansi) return segment.value;
    const boundaries = new Set([segment.start, segment.end]);
    for (const span of spans) {
      if (span.end <= segment.start || span.start >= segment.end) continue;
      boundaries.add(Math.max(segment.start, span.start));
      boundaries.add(Math.min(segment.end, span.end));
    }
    const points = [...boundaries].sort((a, b) => a - b);
    let rendered = "";
    for (let index = 0; index < points.length - 1; index++) {
      const start = points[index];
      const end = points[index + 1];
      const text = segment.value.slice(start - segment.start, end - segment.start);
      const highlighted = spans.some((span) => start >= span.start && end <= span.end);
      rendered += highlighted ? style(text) : text;
    }
    return rendered;
  }).join("");
}

export function createPickerTheme(
  base: EditorTheme,
  semanticTheme: () => SemanticTheme,
  pickerWidth: () => number,
): EditorTheme {
  return {
    borderColor: base.borderColor,
    selectList: {
      selectedPrefix: (text) => semanticTheme().fg("text", text),
      selectedText: (text) => {
        const withoutArrow = text.replace(/^→ /, "  ");
        const padding = " ".repeat(Math.max(0, pickerWidth() - visibleWidth(withoutArrow)));
        return semanticTheme().bg("selectedBg", semanticTheme().fg("text", withoutArrow + padding));
      },
      description: (text) => semanticTheme().fg("muted", text),
      scrollInfo: (text) => semanticTheme().fg("dim", text),
      noMatch: (text) => semanticTheme().fg("muted", text),
    },
  };
}

export class PolishedEditor extends CustomEditor {
  private readonly pickerState: { width: number };
  private readonly semanticTheme: () => SemanticTheme;
  private readonly togglePlan: () => void;
  private readonly isAgentRunning: () => boolean;
  private readonly showControlHint: (kind: "interrupt-confirm" | "exit-confirm" | "clear") => void;
  private lastInterruptAt = 0;
  private controlHintTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    tui: TUI,
    editorTheme: EditorTheme,
    keybindings: KeybindingsManager,
    semanticTheme: () => SemanticTheme,
    togglePlan: () => void = () => {},
    isAgentRunning: () => boolean = () => false,
    showControlHint: (kind: "interrupt-confirm" | "exit-confirm" | "clear") => void = () => {},
  ) {
    const pickerState = { width: 1 };
    super(tui, createPickerTheme(editorTheme, semanticTheme, () => pickerState.width), keybindings as any);
    this.pickerState = pickerState;
    this.semanticTheme = semanticTheme;
    this.togglePlan = togglePlan;
    this.isAgentRunning = isAgentRunning;
    this.showControlHint = showControlHint;
  }

  private setControlHint(kind: "interrupt-confirm" | "exit-confirm", duration: number): void {
    if (this.controlHintTimer) clearTimeout(this.controlHintTimer);
    this.showControlHint(kind);
    this.controlHintTimer = setTimeout(() => {
      this.controlHintTimer = null;
      this.showControlHint("clear");
    }, duration);
    this.controlHintTimer.unref?.();
  }

  handleInput(data: string): void {
    if (getKeybindings().matches(data, "tui.input.tab") && !this.isShowingAutocomplete()) {
      this.togglePlan();
      return;
    }
    if (matchesKey(data, Key.escape) && !this.isShowingAutocomplete() && this.isAgentRunning()) {
      const now = Date.now();
      if (now - this.lastInterruptAt >= 1200) {
        this.lastInterruptAt = now;
        this.setControlHint("interrupt-confirm", 1200);
        return;
      }
      this.lastInterruptAt = 0;
      this.showControlHint("clear");
    } else if (matchesKey(data, Key.ctrl("c"))) {
      this.setControlHint("exit-confirm", 500);
    }
    super.handleInput(data);
  }

  protected renderBottomBorder(width: number, hiddenLineCount: number): string {
    if (this.isShowingAutocomplete()) return this.semanticTheme().fg("border", "─".repeat(width));
    return super.renderBottomBorder(width, hiddenLineCount);
  }

  render(width: number): string[] {
    this.pickerState.width = Math.max(1, width - this.getPaddingX() * 2);
    const mentionStyle = (text: string) => this.semanticTheme().bold(this.semanticTheme().fg("warning", text));
    const lines = super.render(width).map((line) => styleFileMentions(line, mentionStyle));
    if (this.isShowingAutocomplete()) lines.push(this.semanticTheme().fg("border", "─".repeat(width)));
    return lines;
  }
}

export default function editorPolish(pi: any): void {
  let agentRunning = false;

  pi.on("agent_start", () => { agentRunning = true; });
  pi.on("agent_settled", () => {
    agentRunning = false;
    pi.events.emit(EVENTS.editorControlHint, { kind: "clear" });
  });

  pi.on("session_start", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    ctx.ui.setEditorComponent((tui: TUI, editorTheme: EditorTheme, keybindings: KeybindingsManager) => (
      new PolishedEditor(
        tui,
        editorTheme,
        keybindings,
        () => ctx.ui.theme,
        () => pi.events.emit(EVENTS.planToggle, { ctx }),
        () => agentRunning,
        (kind) => pi.events.emit(EVENTS.editorControlHint, { kind }),
      )
    ));
  });
}
