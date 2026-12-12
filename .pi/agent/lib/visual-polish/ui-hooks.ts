import { UI_COLORS, UI_BACKGROUNDS, uiTheme } from "./colors.ts";
import { TruncatedText, stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { SUBAGENT_ROLES } from "../subagents/roles.ts";
const QUEUED_MESSAGE_COLOR_PATCH = Symbol.for("rabeez.pi.queued-message-colors");
const SCROLL_TO_END_PILL_PATCH = Symbol.for("rabeez.pi.scroll-to-end-pill");
const CHAT_SCROLLBAR_PATCH = Symbol.for("rabeez.pi.chat-scrollbar");

/** Pi 1.6's fullscreen viewport has the primary transcript as a direct child.
 * Keep the native ScrollView and its mouse geometry; only alter its content width
 * and style callbacks. Never touch the dock or secondary (sidebar) ScrollView. */
export function installChatScrollbar(root: any): () => void {
  const view = root?.children?.find((child: any) => child?.primary === true &&
    typeof child.getContentWidth === "function" &&
    typeof child.scrollbarTrackStyle === "function" && typeof child.scrollbarThumbStyle === "function");
  if (!view) return () => {};
  view[CHAT_SCROLLBAR_PATCH]?.restore();
  const { getContentWidth, scrollbarTrackStyle, scrollbarThumbStyle } = view;
  const inheritedWidth = !Object.hasOwn(view, "getContentWidth");
  const patch = {
    restore() {
      if (view[CHAT_SCROLLBAR_PATCH] !== patch) return;
      if (inheritedWidth) delete view.getContentWidth;
      else view.getContentWidth = getContentWidth;
      view.scrollbarTrackStyle = scrollbarTrackStyle;
      view.scrollbarThumbStyle = scrollbarThumbStyle;
      delete view[CHAT_SCROLLBAR_PATCH];
    },
  };
  // Reserve the same gutter even when auto hides the scrollbar. In always mode
  // the native view already reserves it; do not subtract a second column.
  view.getContentWidth = (width: number) => Math.min(getContentWidth.call(view, width), width > 1 ? width - 1 : width);
  view.scrollbarTrackStyle = scrollbarThumbStyle;
  view.scrollbarThumbStyle = scrollbarTrackStyle;
  view[CHAT_SCROLLBAR_PATCH] = patch;
  return patch.restore;
}

export function installScrollToEndPill(tui: any, themeOrGetter: any): () => void {
  const previous = tui[SCROLL_TO_END_PILL_PATCH];
  previous?.restore?.();
  const original = typeof previous?.original === "function" ? previous.original : tui.scrollToEndIndicator;
  if (typeof original !== "function") return () => {};

  const pill = () => {
    const theme = uiTheme(themeOrGetter);
    // Also heal caps left behind by the old identity-based proxy cleanup.
    const label = stripTerminalSequences(String(original.call(tui) ?? ""))
      .trim().replace(/^(?:\s*)+/, "").replace(/(?:\s*)+$/, "").trim();
    if (!label) return "";
    const token = UI_COLORS.secondary;
    const body = theme.style(` ${label} `, { fg: theme.colors[UI_BACKGROUNDS.userMessage], bg: theme.colors[token], bold: true });
    return `${theme.fg(token, "")}${body}${theme.fg(token, "")}`;
  };
  const state = {
    original,
    restore() {
      // Pi's stable TUI proxy rebinds methods, so function identity never matches.
      // Symbol values are stable. Assignment also forwards where delete does not.
      if (tui[SCROLL_TO_END_PILL_PATCH] !== state) return;
      tui.scrollToEndIndicator = original;
      tui[SCROLL_TO_END_PILL_PATCH] = undefined;
    },
  };
  tui.scrollToEndIndicator = pill;
  tui[SCROLL_TO_END_PILL_PATCH] = state;
  return state.restore;
}

export function colorizeSubagentRoles(text: string, theme: any): string {
  return SUBAGENT_ROLES.reduce(
    (rendered, role) => rendered.replace(new RegExp(`\\b${role.id}\\b`, "g"), (name) => theme.fg(role.colorToken, name)),
    text,
  );
}

export function installQueuedMessageColors(themeOrGetter: any): () => void {
  const prototype = TruncatedText.prototype as any;
  prototype[QUEUED_MESSAGE_COLOR_PATCH]?.restore?.();
  const original = prototype.render;

  function patched(this: any, width: number): string[] {
    const lines = original.call(this, width);
    // TruncatedText only displays the first line, even for multiline prompts.
    const firstLine = String(this.text ?? "").split(/\r?\n/, 1)[0];
    const match = /^\s*(Steering|Follow-up):\s*(.*)$/.exec(stripTerminalSequences(firstLine));
    if (!match || lines.length === 0) return lines;
    const theme = uiTheme(themeOrGetter);
    const indent = /^\s*/.exec(stripTerminalSequences(lines[0]))?.[0] ?? "";
    const label = theme.bold(theme.fg(UI_COLORS.primary, `${match[1]}:`));
    const content = match[2] ? ` ${theme.fg(UI_COLORS.muted, match[2])}` : "";
    const rendered = truncateToWidth(`${indent}${label}${content}`, Math.max(1, width), "…");
    return [rendered + " ".repeat(Math.max(0, width - visibleWidth(rendered))), ...lines.slice(1)];
  }

  const state = {
    restore() {
      if (prototype.render === patched) prototype.render = original;
      if (prototype[QUEUED_MESSAGE_COLOR_PATCH] === state) delete prototype[QUEUED_MESSAGE_COLOR_PATCH];
    },
  };
  prototype.render = patched;
  prototype[QUEUED_MESSAGE_COLOR_PATCH] = state;
  return state.restore;
}

