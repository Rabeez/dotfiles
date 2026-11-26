export type TodoStatus = "pending" | "in_progress" | "completed";

export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
}

export function parseTodos(value: unknown): TodoItem[] | null {
  if (!value || typeof value !== "object") return null;
  const object = value as Record<string, unknown>;
  const source = object.todos ?? object.items ?? object.list ?? value;
  if (!Array.isArray(source)) return null;
  return source.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    const content = typeof item.content === "string" ? item.content : typeof item.text === "string" ? item.text : "";
    if (!content) return [];
    let status: TodoStatus = "pending";
    if (item.done === true || item.completed === true || item.status === "completed" || item.status === "done") status = "completed";
    else if (item.in_progress === true || item.active === true || item.status === "in_progress" || item.status === "active") status = "in_progress";
    return [{ id: String(item.id ?? index), content, status }];
  });
}

export function todosFromBranch(branch: unknown): TodoItem[] {
  if (!Array.isArray(branch)) return [];
  let latest: TodoItem[] | null = null;
  for (const entry of branch) {
    const message = entry?.type === "message" ? entry.message : null;
    if (message?.role !== "toolResult" || !/todo/i.test(message.toolName ?? "")) continue;
    latest = parseTodos(message.details) ?? latest;
  }
  return latest ?? [];
}
