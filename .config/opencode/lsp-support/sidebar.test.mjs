import assert from "node:assert/strict"
import test from "node:test"
import { lspColor, lspRows, sessionTodos, todoColor, watchStatus } from "./src/sidebar-state.ts"
import { LspManager } from "./src/manager.ts"
import { resolveSettings } from "./src/config.ts"

test("sidebar status is lazy, strict JSON, and does not report configured servers as running", () => {
  const manager = new LspManager(resolveSettings(process.cwd(), {}), process.cwd())
  const snapshot = manager.status()
  assert.deepEqual(snapshot, { configured: 11, servers: [] })
  assert.deepEqual(lspRows(snapshot.servers), [], "Unused configured servers must never appear in the sidebar")
  assert.deepEqual(lspRows([
      { id: "ruff", state: "running", documents: 1 },
      { id: "json", state: "starting", documents: 0 },
      { id: "lua", state: "failed", documents: 0 },
      { id: "ruff (nested)", state: "failed", documents: 1 },
    ]), [
      { id: "ruff", state: "failed" }, { id: "json", state: "starting" }, { id: "lua", state: "failed" },
    ])
})

test("todo markers and LSP dots retain native semantic theme colors", () => {
  const theme = { text: {
    muted: "gray", faint: "faint",
    feedback: { success: { base: "green" }, warning: { base: "yellow" }, error: { base: "red" } },
  } }
  assert.deepEqual(["completed", "in_progress", "pending", "cancelled"].map((s) => todoColor(theme, s)),
    ["green", "yellow", "gray", "faint"])
  assert.deepEqual(["running", "starting", "failed", "stopped"].map((s) => lspColor(theme, s)),
    ["green", "yellow", "red", "gray"])
})

test("sidebar refresh avoids overlapping calls, drops late results, and cancels on disposal", async () => {
  let tick, resolve, signal
  let requests = 0, renders = 0, cancelled = false
  const stop = watchStatus(
    (s) => { signal = s; requests++; return new Promise((done) => { resolve = done }) },
    () => { renders++ },
    () => assert.fail("Unexpected failure"),
    { every: (fn) => { tick = fn; return 1 }, cancel: () => { cancelled = true } },
  )
  tick()
  assert.equal(requests, 1)
  stop()
  assert.equal(signal.aborted, true)
  resolve({ configured: 11, servers: [] })
  await Promise.resolve()
  assert.equal(renders, 0)
  assert.equal(cancelled, true)
})

test("sidebar errors are explicitly unavailable and a later refresh can recover", async () => {
  let tick, failures = 0, renders = 0, calls = 0
  const stop = watchStatus(
    async () => { if (++calls === 1) throw new Error("unavailable"); return { configured: 0, servers: [] } },
    () => { renders++ }, () => { failures++ },
    { every: (fn) => { tick = fn; return 1 }, cancel() {} },
  )
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(failures, 1)
  tick()
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(renders, 1)
  stop()
})

test("ordered sidebar uses native todo snapshots, ignores failed calls and respects revert/clear", () => {
  const todo = (id, todos, status = "completed") => ({
    id, type: "assistant",
    content: [{ type: "tool", name: "todowrite", state: { status, input: { todos } } }],
  })
  const first = { content: "First task", status: "completed" }
  const second = { content: "Current task", status: "in_progress" }
  const messages = [
    todo("a", [first]), todo("b", [first, second]),
    todo("c", [{ content: "Failed mutation", status: "pending" }], "failed"),
  ]
  assert.deepEqual(sessionTodos(messages), [first, second])
  assert.deepEqual(sessionTodos(messages, "b"), [first])
  assert.deepEqual(sessionTodos([...messages, todo("d", [])]), [])
  assert.deepEqual(sessionTodos([{ type: "user", content: "not a todo" }]), [])
})
