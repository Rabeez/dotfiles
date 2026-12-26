import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export const MAX_VISIBLE = 10;
export const PICKER_CHROME_ROWS = 8;
const MAIN_PICKER_WIDTH = 72;
const MAX_PREVIEW_WIDTH = 60;
const PREVIEW_GAP = 1;

export function paletteLayout(columns: number, sessionPicker = false, mainPicker = !sessionPicker) {
  const available = Math.max(1, columns - 2);
  const maxPickerWidth = sessionPicker ? 90 : mainPicker ? MAIN_PICKER_WIDTH : 54;
  const sideBySide = available >= (sessionPicker || mainPicker ? maxPickerWidth + PREVIEW_GAP + 31 : 68);
  const total = Math.min(available, sideBySide ? maxPickerWidth + PREVIEW_GAP + MAX_PREVIEW_WIDTH : maxPickerWidth);
  // Favor readable names first, then give extra width to the preview.
  const pickerWidth = sideBySide ? Math.min(maxPickerWidth, total - PREVIEW_GAP - 31) : total;
  const pickerCol = Math.floor((columns - total) / 2);
  return {
    pickerWidth,
    previewWidth: sideBySide ? total - pickerWidth - PREVIEW_GAP : 0,
    pickerCol,
    previewCol: pickerCol + pickerWidth + PREVIEW_GAP,
  };
}

export function pickerLimit(rows: number, reservedRows = 0): number {
  return Math.max(1, Math.min(MAX_VISIBLE, rows - PICKER_CHROME_ROWS - reservedRows - 2));
}

export function truncate(text: string, width: number): string {
  return width > 0 ? truncateToWidth(text, width) : "";
}

export function pad(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

export function pickerPanel(width: number, theme: Theme, color: Parameters<Theme["fg"]>[0]) {
  const inner = width - 2;
  const border = (text: string) => theme.fg(color, text);
  return {
    inner,
    top: border(`╭${"─".repeat(inner)}╮`),
    bottom: border(`╰${"─".repeat(inner)}╯`),
    row: (text: string) => `${border("│")}${pad(truncate(text, inner), inner)}${border("│")}`,
  };
}
