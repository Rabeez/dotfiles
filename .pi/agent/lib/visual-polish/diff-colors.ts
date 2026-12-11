import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { dispatchMouseEvent } from "@earendil-works/pi-tui/dist/tui.js";
import { UI_COLORS } from "./colors.ts";

export function diffCountText(text: string, theme: any): string {
  return text.replace(/[+−-]\d+/g, (count) => theme.fg(count.startsWith("+") ? UI_COLORS.addition : UI_COLORS.removal, count));
}

/** Normalize only a downstream edit heading, never its diff/code body or payload. */
export function diffHeadingColors(inner: any, details: any, theme: any): any {
  if (!inner || !Number.isFinite(details?.linesAdded) || !Number.isFinite(details?.linesRemoved)) return inner;
  const paintLast = (line: string, token: string, color: string) => {
    const index = line.lastIndexOf(token);
    if (index < 0 || /\d/.test(line[index + token.length] ?? "")) return line;
    return line.slice(0, index) + theme.fg(color, token) + line.slice(index + token.length);
  };
  return {
    render(width: number): string[] {
      const lines = inner.render(width);
      if (!/^\s*[←→]?\s*(?:edit|write|apply_patch|patch)\b/i.test(stripTerminalSequences(lines[0] ?? ""))) return lines;
      return lines.map((line: string, index: number) => {
        if (index > 0) return line;
        let colored = details.linesAdded > 0 ? paintLast(line, `+${details.linesAdded}`, UI_COLORS.addition) : line;
        if (details.linesRemoved > 0) {
          colored = paintLast(colored, `-${details.linesRemoved}`, UI_COLORS.removal);
          colored = paintLast(colored, `−${details.linesRemoved}`, UI_COLORS.removal);
        }
        return colored;
      });
    },
    handleMouse(event: any) { return dispatchMouseEvent(inner, event); },
    handleInput(data: string) { return inner.handleInput?.(data); },
    invalidate() { inner.invalidate?.(); },
  };
}
