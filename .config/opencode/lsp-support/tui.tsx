import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { LspStatus } from "./rpc.ts"
import { lspColor, lspRows, sessionTodos, todoColor, watchStatus, type LspSnapshot } from "./src/sidebar-state.ts"

function Todos(props: { api: any; sessionID: string }) {
  const [open, setOpen] = createSignal(true)
  const list = createMemo(() => sessionTodos(
    props.api.data.session.message.list(props.sessionID) ?? [],
    props.api.data.session.get(props.sessionID)?.revert?.messageID,
  ))
  const theme = props.api.theme
  const markers = { pending: "[ ]", in_progress: "[•]", completed: "[✓]", cancelled: "[-]" }
  return (
    <Show when={list().length > 0}>
      <box flexDirection="column">
        <text fg={theme.text.base} onMouseDown={() => setOpen(!open())}><b>{open() ? "▼" : "▶"} Todo</b></text>
        <Show when={open()}>
          <For each={list()}>{(todo) => (
            <box flexDirection="row" gap={0}>
              <text flexShrink={0} fg={todoColor(theme, todo.status)}>{markers[todo.status]}{" "}</text>
              <text flexGrow={1} wrapMode="word"
                fg={todo.status === "in_progress" ? theme.text.feedback.warning.base : todo.status === "cancelled" ? theme.text.faint : theme.text.muted}
                attributes={todo.status === "cancelled" ? TextAttributes.STRIKETHROUGH : undefined}
              >{todo.content}</text>
            </box>
          )}</For>
        </Show>
      </box>
    </Show>
  )
}

function Status(props: { api: any; sessionID: string }) {
  const [snapshot, setSnapshot] = createSignal<LspSnapshot>()
  const [unavailable, setUnavailable] = createSignal(false)
  const [open, setOpen] = createSignal(true)
  const theme = props.api.theme
  createEffect(() => {
    const directory = props.api.data.session.get(props.sessionID)?.location?.directory
      ?? props.api.location?.directory ?? props.api.data.location.default()?.directory
    setSnapshot(undefined)
    setUnavailable(false)
    if (!directory) return
    const stop = watchStatus(
      (signal) => props.api.client.rpc(LspStatus).status({}, { location: { directory }, signal }),
      (value) => { setSnapshot(value); setUnavailable(false) },
      () => { setSnapshot(undefined); setUnavailable(true) },
    )
    onCleanup(stop)
  })
  return (
    <Show when={unavailable() || (snapshot()?.servers.length ?? 0) > 0}>
    <box flexDirection="column">
      <text fg={theme.text.base} onMouseDown={() => setOpen(!open())}>
        <b>{open() ? "▼" : "▶"} LSP</b>
      </text>
      <Show when={open()}>
        <Show when={unavailable()}>
          <text fg={theme.text.feedback.error.base}>• Status unavailable</text>
        </Show>
        <For each={lspRows(snapshot()?.servers ?? [])}>{(server) => (
          <box flexDirection="row" gap={1}>
            <text flexShrink={0} fg={lspColor(theme, server.state)}>•</text>
            <text fg={theme.text.base} wrapMode="word"><b>{server.id}</b></text>
          </box>
        )}</For>
      </Show>
    </box>
    </Show>
  )
}

export default Plugin.define({
  id: "dotfiles.lsp-sidebar",
  setup(api) {
    if (api.options.sidebar === false) return
    return api.ui.slot({
      append: "sidebar.content",
      render: ({ sessionID }) => (
        <box flexDirection="column" gap={1}>
          <Status api={api} sessionID={sessionID} />
          <Todos api={api} sessionID={sessionID} />
        </box>
      ),
    })
  },
})
