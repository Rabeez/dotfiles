import { stat } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { touchedFiles } from "./diagnostics.ts"
import { displayPath } from "./format.ts"
import { insideProject, projectPath, type LspManager, type FileDiagnostics } from "./manager.ts"
import type { Diagnostic } from "./client.ts"

const SEVERITIES = ["", "error", "warning", "information", "hint"]
const LIMIT = 30

export function formatDiagnostics(path: string, report: FileDiagnostics): string {
  const lines = [`LSP diagnostics: ${path}`]
  if (!report.servers.length) lines.push("UNCONFIRMED: no configured server applies; not a clean result.")
  for (const server of report.servers) {
    lines.push(server.status === "reported"
      ? `${server.id}: ${server.count} diagnostic(s) returned after synchronization.`
      : `${server.id}: UNCONFIRMED — ${server.detail ?? "no current report"}; not a clean result.`)
  }
  for (const item of (report.file ?? []).slice(0, LIMIT)) {
    lines.push(`${item.source ?? "LSP"} ${SEVERITIES[item.severity ?? 1]} ${item.code ?? ""} [${item.range.start.line + 1}:${item.range.start.character + 1}] ${item.message}`)
  }
  if ((report.file?.length ?? 0) > LIMIT) lines.push(`… ${report.file!.length - LIMIT} more diagnostic(s) omitted.`)
  lines.push("Snapshot only, not a compiler/test pass. Unversioned push reports are best-effort; a missing report is never treated as clean.")
  return lines.join("\n")
}

export function diagnosticTool(manager: LspManager, root: string) {
  return {
    name: "lsp_diagnostics",
    description: "Read current on-disk file contents, synchronize with its language servers, and wait for new diagnostics (all severities). Reports unavailable/silent servers explicitly; never equates a timeout with a clean file. Use after shell/external edits too. Paths must remain inside this project.",
    input: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute or project-relative file path" },
        timeoutMs: { type: "integer", minimum: 100, maximum: 60000, description: "Total budget including server startup; default 20000 ms" },
      },
      required: ["path"],
      additionalProperties: false,
    },
    options: { codemode: false, permission: "lsp" },
    output: { type: "object", additionalProperties: true },
    async execute(input: { path: string; timeoutMs?: number }, context: { signal?: AbortSignal } = {}) {
      const file = projectPath(root, input.path)
      if (!await insideProject(root, file) || !(await stat(file)).isFile()) throw new Error("LSP diagnostics requires an existing file inside the project (including symlink target).")
      const budget = Math.max(100, Math.min(60000, input.timeoutMs ?? 20000))
      const signal = context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(budget)]) : AbortSignal.timeout(budget)
      try {
        // Reserve time for startup/formatting instead of racing the outer deadline.
        const report = await manager.diagnostics(file, Math.min(budget / 2, 5000), signal)
        const otherReports: string[] = []
        for (const [uri, diagnostics] of report.others) {
          if (!uri.startsWith("file:") || !diagnostics.length || otherReports.length >= 5) continue
          const other = fileURLToPath(uri)
          if (!await insideProject(root, other)) continue
          otherReports.push(formatDiagnostics(displayPath(other, root), {
            file: diagnostics, others: new Map(),
            servers: [{ id: "Other-file report received during check (best-effort)", status: "reported", count: diagnostics.length }],
          }))
        }
        return {
          // V2 structured outputs must be JSON, including optional nested fields.
          output: JSON.parse(JSON.stringify({ diagnostics: report.file ?? null, servers: report.servers })),
          content: [formatDiagnostics(displayPath(file, root), report), ...otherReports].join("\n\n"),
          metadata: JSON.parse(JSON.stringify({ path: input.path, diagnostics: { [input.path]: report.file ?? [] }, servers: report.servers })),
        }
      } catch (error) {
        context.signal?.throwIfAborted()
        return { output: { unconfirmed: true }, content: `LSP diagnostics: ${input.path}\nUNCONFIRMED: ${String(error)}. No clean result established.`, metadata: { unconfirmed: true } }
      }
    },
  }
}

export function automaticDiagnostics(manager: LspManager, root: string, enabled: boolean) {
  const tool = diagnosticTool(manager, root)
  const run = async (event: any) => {
    if (event.status !== "completed") return
    if (event.tool === "read" && typeof event.input?.path === "string") {
      const file = projectPath(root, event.input.path)
      if (manager.serversFor(file).length && await insideProject(root, file))
        void manager.sync(file, AbortSignal.timeout(15000)).catch(() => undefined)
      return
    }
    if (!["write", "edit", "patch", "apply_patch"].includes(event.tool)) return
    const { changed, deleted } = touchedFiles(event, root)
    await Promise.all(deleted.map((path) => manager.close(path)))
    if (!enabled) return
    const files = (await Promise.all(changed.map(async (path) =>
      manager.serversFor(path).length && await insideProject(root, path) ? path : undefined))).filter((p): p is string => !!p)
    // Total wait per mutation stays bounded even for a large patch.
    const results = await Promise.all(files.map(async (path) => ({
      path, result: await tool.execute({ path, timeoutMs: 15000 }),
    })))
    if (!results.length) return
    const metadata: Record<string, Diagnostic[]> = { ...event.result.metadata?.diagnostics }
    for (const { path, result } of results) {
      const diagnostics = result.metadata?.diagnostics?.[path]
      if (diagnostics) {
        metadata[path] = diagnostics
        metadata[displayPath(path, root)] = diagnostics
        if (event.input?.path && projectPath(root, event.input.path) === path) metadata[event.input.path] = diagnostics
      }
    }
    event.result.metadata = { ...event.result.metadata, diagnostics: metadata }
    const text = "\n\n" + results.map(({ result }) => result.content).join("\n\n")
    if (typeof event.result.content === "string") event.result.content += text
    else if (Array.isArray(event.result.content)) event.result.content.push({ type: "text", text })
    else if (typeof event.result.output === "string") event.result.output += text
    else event.result.content = text.trimStart()
  }
  return async (event: any) => {
    try {
      await run(event)
    } catch (error) {
      // Diagnostics must not turn a successful filesystem mutation into failure.
      if (event.status !== "completed" || !["write", "edit", "patch", "apply_patch"].includes(event.tool)) return
      const text = `\n\nLSP diagnostics UNCONFIRMED: ${String(error)}. No clean result established.`
      if (typeof event.result.content === "string") event.result.content += text
      else if (Array.isArray(event.result.content)) event.result.content.push({ type: "text", text })
      else event.result.content = text.trimStart()
    }
  }
}
