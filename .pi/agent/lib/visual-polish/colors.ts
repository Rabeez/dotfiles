/** Semantic roles, not a second palette: the active Pi theme owns the colors. */
export const UI_COLORS = {
  primary: "accent",       // Catppuccin Mauve
  secondary: "mdLink",     // Catppuccin Blue; interactive labels/disclosures
  text: "text",
  heading: "toolTitle",
  output: "toolOutput",
  muted: "muted",
  subtle: "dim",
  border: "borderMuted",
  success: "success",
  warning: "warning",
  orange: "bashMode",      // Catppuccin Peach
  error: "error",
  addition: "toolDiffAdded",
  removal: "toolDiffRemoved",
} as const;

export const UI_BACKGROUNDS = {
  main: null,              // Inherit the selected theme/terminal background.
  userMessage: "userMessageBg",
  panel: "customMessageBg",
  selection: "selectedBg",
} as const;

export const SUCCESS_CHECK = "✓";
export const INTERACTION_COLOR = UI_COLORS.secondary;
export type UIColorRole = keyof typeof UI_COLORS;
export type UIBackgroundRole = keyof typeof UI_BACKGROUNDS;

export function uiTheme(themeOrGetter: any): any {
  return typeof themeOrGetter === "function" ? themeOrGetter() : themeOrGetter;
}

export function uiFg(theme: any, role: UIColorRole, text: string): string {
  return theme.fg(UI_COLORS[role], text);
}

export function uiBg(theme: any, role: UIBackgroundRole, text: string): string {
  const token = UI_BACKGROUNDS[role];
  return token === null ? text : theme.bg?.(token, text) ?? text;
}
