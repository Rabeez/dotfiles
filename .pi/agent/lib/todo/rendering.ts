import { SUCCESS_CHECK, UI_COLORS } from "../visual-polish/colors.ts";
import { Text } from "@earendil-works/pi-tui";
import { parseTodos } from "./state.ts";

export function renderTodoList(value: unknown, theme: any): Text {
  const todos = parseTodos(value) ?? [];
  const completed = todos.filter((todo) => todo.status === "completed").length;
  const lines = [
    `${theme.fg(UI_COLORS.heading, theme.bold("Todos"))}${theme.fg(UI_COLORS.muted, `  ${completed}/${todos.length} completed`)}`,
    ...todos.map((todo) => todo.status === "completed"
      ? `  ${theme.fg(UI_COLORS.success, SUCCESS_CHECK)} ${theme.fg(UI_COLORS.subtle, todo.content)}`
      : todo.status === "in_progress"
        ? `  ${theme.fg(UI_COLORS.warning, "◐")} ${theme.fg(UI_COLORS.text, todo.content)}`
        : `  ${theme.fg(UI_COLORS.subtle, "○")} ${theme.fg(UI_COLORS.muted, todo.content)}`),
  ];
  return new Text(lines.join("\n"), 0, 0);
}
