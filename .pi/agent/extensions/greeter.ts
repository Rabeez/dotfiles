import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { foregroundAnsi, getKeybindings, rgbColor, truncateToWidth, visibleWidth, type Keybinding, type KeybindingsManager } from "@earendil-works/pi-tui";
import { bindingText, formatShortcut, PALETTE_SHORTCUT } from "../lib/keybinding-display.ts";

// Pi's original 4×4 half-block pixel grid at 2× scale: eight columns, four rows.
const LOGO = ["CCC ", "B C ", "BB Y", "B  Y"];
const COLORS = { C: rgbColor(228, 138, 122), B: rgbColor(79, 142, 179), Y: rgbColor(234, 182, 93) };
const COLUMN_GAP = 5;

export function renderGreeter(
  width: number,
  height: number,
  theme: Theme,
  bindings: Pick<KeybindingsManager, "getKeys">,
  expanded: boolean,
  paletteAvailable: boolean,
): string[] {
  const keys = (action: Keybinding) => bindingText(bindings, action);
  const clear = keys("app.clear");
  const rows = [
    ["Command palette", paletteAvailable ? formatShortcut(PALETTE_SHORTCUT) : ""],
    ["Exit / close", keys("app.exit") || (clear ? `${clear} twice` : "/quit")],
    ["Startup help", keys("app.tools.expand")],
    ["Bash syntax", "!cmd / !!cmd"],
    ["Slash syntax", "/command"],
    ["Full help", "/hotkeys"],
  ];
  if (expanded) rows.push(
    ["Interrupt", keys("app.interrupt")],
    ["Choose model", keys("app.model.select")],
    ["External editor", keys("app.editor.external")],
    ["Toggle thinking", keys("app.thinking.toggle")],
    ["Queue follow-up", keys("app.message.followUp")],
  );

  const labelWidth = Math.max(...rows.map(([label]) => visibleWidth(label)));
  const hintWidth = Math.max(...rows.map(([, key]) => visibleWidth(key)));
  const logoWidth = LOGO[0].length * 2;
  const tableWidth = labelWidth + 2 + hintWidth;
  const twoColumns = width >= logoWidth + COLUMN_GAP + tableWidth;
  const blockWidth = Math.min(width, tableWidth + (twoColumns ? logoWidth + COLUMN_GAP : 0));
  const left = " ".repeat(Math.floor((width - blockWidth) / 2));
  const logo = LOGO.map((line) => [...line].map((pixel) => {
    if (pixel === " ") return "  ";
    return `${foregroundAnsi(COLORS[pixel as keyof typeof COLORS], theme.getColorMode())}██\x1b[39m`;
  }).join(""));
  const hints = rows.map(([label, key], i) => {
    const action = theme.fg("text", label.padEnd(labelWidth));
    const keyText = theme.fg("accent", key);
    const mark = twoColumns ? `${logo[i - Math.floor((rows.length - logo.length) / 2)] ?? " ".repeat(logoWidth)}${" ".repeat(COLUMN_GAP)}` : "";
    return `${left}${truncateToWidth(`${mark}${action}  ${keyText}`, blockWidth)}`;
  });
  const lines = !twoColumns && width >= logoWidth && height >= hints.length + logo.length + 5
    ? [...logo.map((line) => `${" ".repeat(Math.floor((width - logoWidth) / 2))}${line}`), "", ...hints]
    : hints;
  // Pi's native header container already puts one blank row before its header.
  const top = Math.max(0, Math.floor((height - lines.length) / 2) - 1);
  return [...Array<string>(top).fill(""), ...lines];
}

export default function greeter(pi: ExtensionAPI): void {
  let chatting = false;
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui" || pi.getSettings().quietStartup === true) return;
    chatting = ctx.sessionManager.getBranch().some((entry) => entry.type === "message" || entry.type === "custom_message");
    const paletteAvailable = pi.getCommands().some(({ name, source }) => name === "palette" && source === "extension");
    ctx.ui.setHeader((tui, theme) => {
      let expanded = false;
      return {
        render: (width: number) => chatting ? [] : renderGreeter(width, tui.terminal.rows, theme, getKeybindings(), expanded, paletteAvailable),
        // Pi calls this on its existing startup help / tool output toggle.
        setExpanded(value: boolean) { expanded = value; },
        invalidate() {},
      };
    });
  });
  pi.on("message_start", () => { chatting = true; });
  pi.on("user_bash", () => { chatting = true; });
}
