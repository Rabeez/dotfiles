import { UI_COLORS } from "../lib/visual-polish/colors.ts";
import { Text } from "@earendil-works/pi-tui";
import { EVENTS } from "../lib/contracts/events.ts";
import { renderTodoList } from "../lib/todo/rendering.ts";
import { parseTodos } from "../lib/todo/state.ts";

export default function todo(pi: any): void {
  pi.registerTool({
    name: "todo",
    label: "Update Todos",
    description: "Replace the current session todo list with a complete updated snapshot.",
    promptSnippet: "Track multi-step work with a concise todo list",
    promptGuidelines: [
      "Use todo for work with three or more distinct steps.",
      "Keep exactly one item in_progress while work remains.",
      "Send the complete list on every update and mark items completed only after verification.",
    ],
    parameters: {
      type: "object",
      properties: { todos: { type: "array", items: { type: "object", properties: { id: { type: "string" }, content: { type: "string" }, status: { type: "string", enum: ["pending", "in_progress", "completed"] } }, required: ["id", "content", "status"], additionalProperties: false } } },
      required: ["todos"],
      additionalProperties: false,
    },
    async execute(_toolCallId: string, params: any) {
      const todos = parseTodos(params) ?? [];
      pi.events?.emit?.(EVENTS.todoUpdated, { todos });
      const completed = todos.filter((item) => item.status === "completed").length;
      return { content: [{ type: "text", text: `Todos updated: ${completed}/${todos.length} completed` }], details: { todos } };
    },
    renderCall(args: any, theme: any) {
      const count = parseTodos(args)?.length ?? 0;
      return new Text(`${theme.fg(UI_COLORS.heading, theme.bold("Update todos"))}${theme.fg(UI_COLORS.muted, `  ${count} items`)}`, 0, 0);
    },
    renderResult(result: any, _options: any, theme: any) {
      return renderTodoList(result?.details ?? result, theme);
    },
  });
}
