import assert from "node:assert/strict"
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { homedir } from "node:os"
import { test } from "node:test"
import plugin from "./local.ts"
import { resolveSettings } from "./src/config.ts"
import { LspManager } from "./src/manager.ts"
import { diagnosticTool } from "./src/opencode_lsp_diagnostics.ts"
import { ROOT_MARKERS } from "./src/opencode_lsp_roots.ts"

const scratch = process.env.OPENCODE_LSP_TEST_TMP ?? "/private/var/folders/qc/844pqtpd1flfkplxtmghht6m0000gn/T/opencode"
const settings = resolveSettings(process.cwd(), {})
function strictJson(value) {
  assert.notEqual(value, undefined, "undefined is not a JSON value")
  if (typeof value === "number") assert.ok(Number.isFinite(value))
  else if (Array.isArray(value)) value.forEach(strictJson)
  else if (value !== null && typeof value === "object") Object.values(value).forEach(strictJson)
  else assert.ok(value === null || ["string", "number", "boolean"].includes(typeof value))
}

test("all eleven Pi server commands and nearest-root defaults are available", async () => {
  const pi = JSON.parse(await readFile(new URL("../../../.pi/agent/lsp.json", import.meta.url), "utf8"))
  assert.equal(settings.servers.length, 11)
  for (const server of settings.servers) {
    await access(server.command[0])
    assert.ok(ROOT_MARKERS[server.id])
    const original = pi.servers.find((s) => s.id === server.id)
    assert.deepEqual(server.command, [original.bin.replace(/^~\//, homedir() + "/"), ...original.args])
    assert.deepEqual(ROOT_MARKERS[server.id], original.rootMarkers)
  }
})

test("real Ruff and JSON: post-edit feedback, explicit diagnostics, fixes, navigation, boundary refusal", { timeout: 60000 }, async () => {
  const root = await mkdtemp(join(scratch, "opencode_lsp_real-"))
  const tools = []
  let after
  let cleanup
  let status
  let statusDisposed = false
  try {
    await writeFile(join(root, "package.json"), '{"name":"opencode-lsp-test"}')
    await mkdir(join(root, "nested"))
    cleanup = await plugin.setup({
      location: { directory: root },
      options: { lsp: Object.fromEntries(settings.servers.map((s) => [s.id, { disabled: !["ruff", "json-language-server"].includes(s.id) }])) },
      rpc: { register: async (contract, handlers) => {
        assert.equal(contract.id, "dotfiles.lsp")
        status = handlers.status
        return { dispose() { statusDisposed = true } }
      } },
      tool: {
        transform: async (fn) => { fn({ add: (tool) => tools.push(tool) }); return { dispose() {} } },
        hook: async (name, fn) => { assert.equal(name, "execute.after"); after = fn; return { dispose() {} } },
      },
    })
    assert.deepEqual(await status(), { configured: 2, servers: [] }, "Status must not eagerly start servers")
    const diagnostics = tools.find((tool) => tool.name === "lsp_diagnostics")
    const nav = tools.find((tool) => tool.name === "lsp")
    assert.ok(diagnostics && nav && after)
    for (const [name, invalid, valid, pattern] of [
      ["a.py", "print(opencode_lsp_undefined)\n", 'print("fixed")\n', /F821|undefined/],
      ["a.json", '{"broken": }\n', '{"fixed": true}\n', /Expected|Value expected|expected/i],
    ]) {
      const path = join(root, name)
      await writeFile(path, invalid)
      const event = { tool: "write", status: "completed", input: { path }, result: { output: { target: path }, content: "Written." } }
      await after(event)
      assert.match(event.result.content, pattern)
      assert.ok(event.result.metadata.diagnostics[path].length, "automatic diagnostics must reach tool metadata")
      const bad = await diagnostics.execute({ path, timeoutMs: 15000 })
      strictJson(bad)
      assert.match(bad.content, pattern)
      assert.ok(bad.metadata.servers.every((s) => s.status === "reported"), bad.content)
      await writeFile(path, valid)
      const correction = { tool: "edit", status: "completed", input: { path }, result: { content: "Edited." } }
      await after(correction)
      assert.deepEqual(correction.result.metadata.diagnostics[path], [], correction.result.content)
      const good = await diagnostics.execute({ path, timeoutMs: 15000 })
      strictJson(good)
      assert.ok(good.metadata.servers.every((s) => s.status === "reported" && s.count === 0), good.content)
      assert.doesNotMatch(good.content, pattern)
      await writeFile(path, invalid)
      const patch = { tool: "patch", status: "completed", input: { patchText: "test patch" },
        result: { output: {}, content: "Success.", metadata: { files: [{ file: path, status: "modified" }] } } }
      await after(patch)
      assert.match(patch.result.content, pattern, "2.4.1 patch metadata.files must trigger diagnostics")
      await writeFile(path, valid)
      const fixedPatch = { tool: "patch", status: "completed", input: { patchText: "test patch" },
        result: { output: {}, content: "Success.", metadata: { files: [{ file: path, status: "modified" }] } } }
      await after(fixedPatch)
      assert.deepEqual(fixedPatch.result.metadata.diagnostics[path], [])
      console.log(`${name}: automatic invalid -> explicit invalid -> automatic corrected -> explicit zero confirmed`)
    }
    const symbols = await nav.execute({ path: join(root, "a.json"), operation: "documentSymbol" })
    assert.match(symbols.content, /fixed/)
    await symlink("/etc/hosts", join(root, "outside.json"))
    await assert.rejects(diagnostics.execute({ path: join(root, "outside.json") }), /inside the project/)
    // Patch moves and deletions must close old paths without reading missing files.
    await after({ tool: "patch", status: "completed", input: {}, result: { output: { applied: [{ type: "delete", target: join(root, "a.py") }] } } })
    const snapshot = await status()
    strictJson(snapshot)
    assert.ok(snapshot.servers.some((server) => server.state === "running"))
    assert.ok(snapshot.servers.every((server) => typeof server.documents === "number"))
  } finally {
    await cleanup?.()
    if (cleanup) assert.equal(statusDisposed, true)
    await rm(root, { recursive: true, force: true })
  }
})

test("missing, silent and unchanged-only servers never reuse cached clean/dirty diagnostics", { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(scratch, "opencode_lsp_fresh-"))
  let manager
  try {
    const fake = join(root, "server.mjs")
    await writeFile(fake, `
      let b=Buffer.alloc(0), calls=0;
      function send(v){const body=JSON.stringify({jsonrpc:"2.0",...v});process.stdout.write("Content-Length: "+Buffer.byteLength(body)+"\\r\\n\\r\\n"+body)}
      process.stdin.on("data", c=>{b=Buffer.concat([b,c]);while(true){const i=b.indexOf("\\r\\n\\r\\n");if(i<0)return;const n=Number(/Content-Length: (\\d+)/i.exec(b.subarray(0,i).toString())[1]);if(b.length<i+4+n)return;const q=JSON.parse(b.subarray(i+4,i+4+n));b=b.subarray(i+4+n);
        if(q.method==="initialize")send({id:q.id,result:{capabilities:{diagnosticProvider:{}}}});
        else if(q.method==="textDocument/diagnostic")send({id:q.id,result:++calls===1?{kind:"full",items:[]}:{kind:"unchanged"}});
        else if(q.method==="shutdown")send({id:q.id,result:null});
        else if(q.method==="exit")process.exit(0);
      }})
    `)
    const path = join(root, "a.test")
    await writeFile(path, "first")
    manager = new LspManager({ servers: [{ id: "fake", command: [process.execPath, fake], extensions: [".test"], env: {} }],
      diagnostics: true, diagnosticsTimeoutMs: 150, initializeTimeoutMs: 1000, requestTimeoutMs: 1000, debug: false }, root)
    const tool = diagnosticTool(manager, root)
    const first = await tool.execute({ path, timeoutMs: 500 })
    assert.equal(first.metadata.servers[0].count, 0)
    await writeFile(path, "changed")
    const second = await tool.execute({ path, timeoutMs: 500 })
    strictJson(second)
    assert.equal(second.metadata.servers[0].status, "unconfirmed")
    assert.match(second.content, /UNCONFIRMED/)
    await manager.shutdown()
    manager = new LspManager({ servers: [{ id: "missing", command: [join(root, "missing")], extensions: [".test"], env: {} }],
      diagnostics: true, diagnosticsTimeoutMs: 100, initializeTimeoutMs: 1000, requestTimeoutMs: 1000, debug: false }, root)
    const unavailable = await diagnosticTool(manager, root).execute({ path, timeoutMs: 500 })
    strictJson(unavailable)
    assert.equal(unavailable.metadata.servers[0].status, "unconfirmed")
    assert.match(unavailable.content, /cannot start/)
    const unsupported = join(root, "plain.unknown")
    await writeFile(unsupported, "text")
    assert.match((await diagnosticTool(manager, root).execute({ path: unsupported })).content, /no configured server/)
  } finally {
    await manager?.shutdown()
    await rm(root, { recursive: true, force: true })
  }
})
