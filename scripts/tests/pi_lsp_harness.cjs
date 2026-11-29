const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");

// A small wire-level server exercises pull/push ordering, no response, and
// unversioned responses without relying on a language server's timing quirks.
if (process.argv[2] === "--server") {
  const mode = process.argv[3];
  let buffer = Buffer.alloc(0);
  const documents = new Map();
  const send = (message) => {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  const diagnostics = (text) => text.includes("bad") ? [{
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
    severity: 1, message: "fixture diagnostic",
  }] : [];
  function receive(message) {
    const { id, method, params } = message;
    if (method === "initialize") {
      send({ id, result: { capabilities: {
        textDocumentSync: { openClose: true, change: 1, save: { includeText: true } },
        ...(mode.startsWith("pull") ? { diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } } : {}),
      } } });
    } else if (method === "textDocument/didOpen" || method === "textDocument/didChange") {
      const doc = params.textDocument;
      documents.set(doc.uri, { version: doc.version, text: doc.text ?? params.contentChanges[0].text });
      if (!mode.startsWith("pull") && mode !== "silent") {
        const current = documents.get(doc.uri);
        send({ method: "textDocument/publishDiagnostics", params: {
          uri: doc.uri, diagnostics: diagnostics(current.text),
          ...(mode === "unversioned" ? {} : { version: current.version }),
        } });
        if (mode === "out-of-order") {
          // A stale empty report must not erase a current error, and a stale
          // error must not resurrect a current clean report.
          send({ method: "textDocument/publishDiagnostics", params: {
            uri: doc.uri, version: current.version - 1,
            diagnostics: diagnostics(current.text.includes("bad") ? "clean" : "bad"),
          } });
        }
      }
    } else if (method === "textDocument/didSave") {
      assert.equal(params.text, documents.get(params.textDocument.uri).text);
    } else if (method === "textDocument/diagnostic") {
      if (mode === "pull-silent") return;
      send({ id, result: mode === "pull-unchanged" ? { kind: "unchanged", resultId: "invalid" } :
        { kind: "full", items: diagnostics(documents.get(params.textDocument.uri).text) } });
    } else if (method === "shutdown") send({ id, result: null });
    else if (method === "exit") process.exit(0);
  }
  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())[1]);
      if (buffer.length < end + 4 + length) return;
      const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString());
      buffer = buffer.subarray(end + 4 + length);
      receive(message);
    }
  });
} else {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}

async function main() {
  const packageDir = process.argv[2];
  const requirePackage = createRequire(path.join(packageDir, "package.json"));
  const requireHost = createRequire(path.join(process.argv[3], "package.json"));
  const requireDiff = createRequire(path.join(process.argv[3], "npm/node_modules/@heyhuynhgiabuu/pi-diff/package.json"));
  // Match Pi's host-module aliases; plugins do not need their own SDK copies.
  const jiti = requirePackage("jiti").createJiti(__filename, {
    moduleCache: false,
    alias: {
      "@earendil-works/pi-tui": requireHost.resolve("@earendil-works/pi-tui"),
      typebox: requireDiff.resolve("typebox"),
    },
  });
  const extension = (await jiti.import(path.join(packageDir, "extensions/pi-lsp/index.ts"))).default;
  const { loadLspConfig } = await jiti.import(path.join(packageDir, "extensions/_shared/config.ts"));
  const { getTrustStorePath } = await jiti.import(path.join(packageDir, "extensions/_shared/trust.ts"));
  const { resolveExecutable } = await jiti.import(path.join(packageDir, "extensions/_shared/paths.ts"));
  const directory = await fs.mkdtemp(path.join(tmpdir(), "pi-lsp-wire-"));
  const oldEnv = { ...process.env };
  try {
    const agentDir = path.join(directory, "agent");
    const cwd = path.join(directory, "workspace");
    await fs.mkdir(agentDir);
    await fs.mkdir(cwd);
    process.env.PI_CODING_AGENT_DIR = agentDir;
    process.env.PI_AGENT_DIR = path.join(directory, "wrong-legacy-dir");
    assert.equal(getTrustStorePath("lsp"), path.join(agentDir, "trust/lsp.json"));
    delete process.env.PI_CODING_AGENT_DIR;
    assert.equal(getTrustStorePath("lsp"), path.join(process.env.PI_AGENT_DIR, "trust/lsp.json"));
    process.env.PI_CODING_AGENT_DIR = agentDir;
    const configPath = path.join(agentDir, "lsp.json");
    const runtimePath = path.join(agentDir, "lsp.runtime.json");
    const config = (server) => fs.writeFile(configPath, JSON.stringify({ version: 1, servers: [server] }));
    const fake = (mode) => ({
      id: "fixture", bin: process.execPath, args: [__filename, "--server", mode],
      diagnosticsWaitMs: 200, startupTimeoutMs: 2000,
    });
    const ctx = { cwd, hasUI: false };
    let file = path.join(cwd, "example.txt");
    async function runServer(server, exercise) {
      await config(server);
      const tools = new Map();
      const handlers = new Map();
      extension({
        registerMessageRenderer() {}, registerTool(tool) { tools.set(tool.name, tool); },
        on(name, handler) { handlers.set(name, handler); },
      });
      const check = async () => (await tools.get("lsp_diagnostics").execute(
        "test", { path: file }, undefined, undefined, ctx,
      )).content.map((item) => item.text).join("\n");
      try { await exercise(check); }
      finally { await handlers.get("session_shutdown")(); }
    }
    for (const mode of ["pull", "push", "out-of-order"]) {
      await runServer(fake(mode), async (check) => {
        await fs.writeFile(file, "bad");
        assert.match(await check(), /fixture diagnostic/, mode);
        // External shell edits never pass through Pi's write/edit hooks.
        execFileSync("/bin/sh", ["-c", 'printf clean > "$1"', "sh", file]);
        assert.match(await check(), /✅ fixture: no diagnostics/, mode);
        await fs.writeFile(file, "bad again");
        assert.match(await check(), /fixture diagnostic/, mode);
        // Unchanged contents still require a response for the new sync version.
        assert.match(await check(), /fixture diagnostic/, mode);
      });
      console.log(`PASS ${mode}: bad → external shell clean → bad → repeated check`);
    }
    for (const mode of ["silent", "unversioned", "pull-silent", "pull-unchanged"]) {
      await runServer(fake(mode), async (check) => {
        const start = Date.now();
        const result = await check();
        assert.doesNotMatch(result, /✅/);
        assert.match(result, /unavailable|no fresh response/);
        assert.ok(Date.now() - start < 4000, mode);
      });
      console.log(`PASS ${mode}: bounded explicit unavailable, never clean`);
    }
    await runServer({ ...fake("push"), bin: "/nonexistent/pi-lsp-test" }, async (check) => {
      assert.match(await check(), /binary not found/);
    });
    await config(fake("push"));
    await fs.writeFile(runtimePath, JSON.stringify({ version: 1, enabled: { fixture: false } }));
    assert.equal((await loadLspConfig(ctx)).items.length, 0);
    await runServer(fake("push"), async (check) => {
      const result = await check();
      assert.match(result, /no matching enabled\/trusted server/);
      assert.doesNotMatch(result, /✅/);
    });
    await fs.writeFile(runtimePath, JSON.stringify({ version: 1, enabled: { fixture: true } }));
    await config({ ...fake("push"), enabled: false });
    assert.equal((await loadLspConfig(ctx)).items.length, 1);
    await fs.writeFile(runtimePath, '{"version":1,"enabled":{"fixture":"false"}}');
    assert.match((await loadLspConfig(ctx)).warnings.join(), /Invalid LSP runtime overrides/);
    assert.equal((await loadLspConfig(ctx)).items.length, 0);
    await fs.unlink(runtimePath);
    await fs.mkdir(path.join(cwd, ".pi"));
    await fs.writeFile(path.join(cwd, ".pi/lsp.json"), JSON.stringify({
      version: 1, servers: [{ id: "untrusted", bin: "/must/not/run" }],
    }));
    await fs.writeFile(runtimePath, '{"version":1,"enabled":{"untrusted":true}}');
    const untrusted = await loadLspConfig(ctx);
    assert.equal(untrusted.items.some((item) => item.id === "untrusted"), false);
    assert.match(untrusted.warnings.join(), /project-local config rejected/);
    await fs.unlink(runtimePath);
    await fs.rm(path.join(cwd, ".pi"), { recursive: true });
    console.log("PASS custom agent dir, legacy fallback, runtime overrides, malformed-state fail closed, project trust");
    assert.equal(resolveExecutable("~/.local/share/nvim/mason/bin/ruff", cwd),
      path.join(process.env.HOME, ".local/share/nvim/mason/bin/ruff"));
    // Exercise the same installed Mason binaries as the real configuration.
    const configured = JSON.parse(await fs.readFile(path.join(process.argv[3], "lsp.json"), "utf8"));
    await fs.mkdir(path.join(cwd, ".git"));
    for (const [id, extension, bad, good, diagnosticPattern] of [
      ["json-language-server", ".json", '{"broken": }', '{"fixed": true}', /Value expected/],
      ["ruff", ".py", "import os\n", 'print("clean")\n', /F401|imported but unused/],
    ]) {
      const server = configured.servers.find((server) => server.id === id);
      assert.ok(server, `Missing real server configuration: ${id}`);
      const executable = resolveExecutable(server.bin, cwd);
      if (!existsSync(executable)) { console.log(`SKIP ${id}: Mason binary missing`); continue; }
      file = path.join(cwd, `example${extension}`);
      await runServer(server, async (check) => {
        await fs.writeFile(file, bad);
        const initial = await check();
        assert.match(initial, diagnosticPattern);
        assert.doesNotMatch(initial, /unavailable|no fresh response|timed out/);
        execFileSync("/bin/sh", ["-c", 'printf "%s" "$2" > "$1"', "sh", file, good]);
        assert.match(await check(), new RegExp(`✅ ${id}: no diagnostics`));
        await fs.writeFile(file, bad);
        const again = await check();
        assert.match(again, diagnosticPattern);
        assert.doesNotMatch(again, /unavailable|no fresh response|timed out/);
      });
      console.log(`PASS real configured ${id}: bad → external shell clean → bad`);
    }
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
    Object.assign(process.env, oldEnv);
    await fs.rm(directory, { recursive: true, force: true });
  }
}
