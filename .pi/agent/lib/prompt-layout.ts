import { Key, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export const promptOverlay = { anchor: "center", width: "90%", maxHeight: "100%" } as const;

export function promptFrame(width: number, terminalRows: number, footerRows: number, border: (line: string) => string) {
  const height = Math.max(1, terminalRows - (terminalRows >= 12 ? 2 : 0));
  const framed = height >= 8 && width >= 12;
  const innerWidth = Math.max(1, width - (framed ? 2 : 0));
  const contentRows = height - (framed ? 2 : 0);
  const showHeader = contentRows >= 3;
  const footerBudget = Math.min(footerRows, Math.max(1, contentRows - 2));
  const bodyRows = contentRows - Number(showHeader) - footerBudget;
  const row = (line: string) => {
    const fitted = truncateToWidth(line, innerWidth);
    const padded = fitted + " ".repeat(Math.max(0, innerWidth - visibleWidth(fitted)));
    return framed ? `${border("│")}${padded}${border("│")}` : padded;
  };
  return {
    innerWidth,
    bodyRows,
    render(header: string, body: string[], footer: string[]): string[] {
      return [
        ...(framed ? [border(`╭${"─".repeat(innerWidth)}╮`)] : []),
        ...(showHeader ? [row(header)] : []),
        ...body.slice(0, bodyRows).map(row),
        ...footer.slice(0, footerBudget).map(row),
        ...(framed ? [border(`╰${"─".repeat(innerWidth)}╯`)] : []),
      ];
    },
  };
}

export function lineWindow(lines: string[], rows: number, requestedTop: number) {
  const maxTop = rows > 0 ? Math.max(0, lines.length - rows) : 0;
  const top = Math.max(0, Math.min(requestedTop, maxTop));
  const end = Math.min(top + rows, lines.length);
  return { top, maxTop, lines: lines.slice(top, end), position: end > top ? `${top + 1}–${end}/${lines.length}` : "" };
}

export function detailScroll(data: string, rows: number): number | undefined {
  if (matchesKey(data, Key.pageUp)) return -Math.max(1, rows - 1);
  if (matchesKey(data, Key.pageDown)) return Math.max(1, rows - 1);
  if (matchesKey(data, Key.home)) return -Infinity;
  if (matchesKey(data, Key.end)) return Infinity;
}

// Render untrusted prompt data as text, not as terminal control sequences.
export function promptText(text: string): string {
  return text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,
    (control) => `\\u{${control.codePointAt(0)!.toString(16)}}`);
}
