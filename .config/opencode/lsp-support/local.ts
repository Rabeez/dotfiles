// V2 server plugin. Upstream index.ts is retained for its regression suite.
import { resolveSettings } from "./src/config.ts"
import { LspManager } from "./src/manager.ts"
import { lspTool } from "./src/tool.ts"
import { diagnosticTool, automaticDiagnostics } from "./src/opencode_lsp_diagnostics.ts"
import { ROOT_MARKERS } from "./src/opencode_lsp_roots.ts"
import { LspStatus } from "./rpc.ts"

export default {
  id: "opencode-lsp-support",
  async setup(ctx: any) {
    const root = ctx.location.directory
    const settings = resolveSettings(root, ctx.options ?? {})
    // Per-server settings still win; these defaults reproduce Pi's nearest roots.
    const configured = { ...settings, servers: settings.servers.map((server) => ({
      ...server, rootMarkers: server.rootMarkers ?? ROOT_MARKERS[server.id],
    })) }
    const manager = new LspManager(configured, root)
    const status = await ctx.rpc.register(LspStatus, { status: async () => manager.status() })
    const tools = await ctx.tool.transform((editor: any) => {
      editor.add(lspTool(manager, root))
      editor.add(diagnosticTool(manager, root))
    })
    const hook = await ctx.tool.hook("execute.after", automaticDiagnostics(manager, root, settings.diagnostics))
    return async () => {
      await status.dispose()
      await hook.dispose()
      await tools.dispose()
      await manager.shutdown()
    }
  },
}
