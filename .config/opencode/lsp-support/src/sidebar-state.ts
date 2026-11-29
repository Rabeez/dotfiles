export interface LspSnapshot {
  configured: number
  servers: { id: string; state: "starting" | "running" | "stopped" | "failed"; documents: number }[]
}

export interface Todo {
  content: string
  status: "pending" | "in_progress" | "completed" | "cancelled"
}

/** Replay the same latest-completed-tool snapshot as OpenCode's native sidebar. */
export function sessionTodos(messages: readonly any[], boundary?: string): Todo[] {
  const stop = boundary ? messages.findIndex((message) => message.id === boundary) : -1
  const visible = stop < 0 ? messages : messages.slice(0, stop)
  const states = new Set(["pending", "in_progress", "completed", "cancelled"])
  for (let i = visible.length - 1; i >= 0; i--) {
    const message = visible[i]
    if (message.type !== "assistant" || !Array.isArray(message.content)) continue
    for (let j = message.content.length - 1; j >= 0; j--) {
      const tool = message.content[j]
      if (tool.type !== "tool" || tool.name !== "todowrite" || tool.state?.status !== "completed") continue
      const todos = tool.state.input?.todos ?? tool.input?.todos
      if (!Array.isArray(todos)) return []
      return todos.flatMap((todo) => todo && typeof todo.content === "string" && todo.content
        ? [{ content: todo.content, status: states.has(todo.status) ? todo.status : "pending" }]
        : [])
    }
  }
  return []
}

export function todoColor(theme: any, status: Todo["status"]) {
  if (status === "completed") return theme.text.feedback.success.base
  if (status === "in_progress") return theme.text.feedback.warning.base
  return status === "cancelled" ? theme.text.faint : theme.text.muted
}

export function lspColor(theme: any, state: LspSnapshot["servers"][number]["state"]) {
  if (state === "running") return theme.text.feedback.success.base
  if (state === "failed") return theme.text.feedback.error.base
  return state === "starting" ? theme.text.feedback.warning.base : theme.text.muted
}

/** Show each relevant language server once, even across multiple package roots. */
export function lspRows(servers: LspSnapshot["servers"]) {
  const rows = new Map<string, LspSnapshot["servers"][number]["state"]>()
  const priority = { stopped: 0, running: 1, starting: 2, failed: 3 }
  for (const server of servers) {
    const id = server.id.split(" (")[0]
    const previous = rows.get(id)
    if (!previous || priority[server.state] > priority[previous]) rows.set(id, server.state)
  }
  return [...rows].map(([id, state]) => ({ id, state }))
}

/** One bounded, non-overlapping request per visible-sidebar refresh. */
export function watchStatus(
  load: (signal: AbortSignal) => Promise<LspSnapshot>,
  success: (value: LspSnapshot) => void,
  failure: () => void,
  timers = { every: (fn: () => void) => setInterval(fn, 3000), cancel: clearInterval },
): () => void {
  const controller = new AbortController()
  let pending = false
  const refresh = async () => {
    if (pending || controller.signal.aborted) return
    pending = true
    try {
      const value = await load(AbortSignal.any([controller.signal, AbortSignal.timeout(2500)]))
      if (!controller.signal.aborted) success(value)
    } catch {
      if (!controller.signal.aborted) failure()
    } finally {
      pending = false
    }
  }
  const interval = timers.every(() => { void refresh() })
  void refresh()
  return () => { controller.abort(); timers.cancel(interval) }
}
