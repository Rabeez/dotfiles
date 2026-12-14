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
  const reported = new Map();
  let ready = false;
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
      const finish = () => {
        ready = true;
        send({ id, result: { capabilities: {
          documentSymbolProvider: true,
          textDocumentSync: { openClose: true, change: 1, save: { includeText: true } },
          ...(mode.startsWith("pull") ? { diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } } : {}),
        }, ...(mode === "lua-silent" ? { serverInfo: { name: "sumneko.lua" } } : {}) } });
      };
      if (mode === "delayed-start") setTimeout(finish, 200); else finish();
    } else if (method === "initialized" && mode === "config") {
      send({ id: "config-sections", method: "workspace/configuration", params: {
        items: [{ section: "Lua.runtime" }, { section: "missing" }, {}],
      } });
    } else if (id === "config-sections" && !method) {
      assert.deepEqual(message.result, [{ version: "Lua 5.1" }, null, { Lua: { runtime: { version: "Lua 5.1" } } }]);
    } else if (method === "textDocument/documentSymbol") {
      send(ready ? { id, result: [] } : { id, error: { code: -32002, message: "Server not initialized" } });
      if (mode === "exit-on-symbols") setTimeout(() => process.exit(0), 10);
    } else if (method === "textDocument/didClose") {
      documents.delete(params.textDocument.uri);
      reported.delete(params.textDocument.uri);
      // Teardown clears must not be mistaken for a reopened document's report.
      send({ method: "textDocument/publishDiagnostics", params: { uri: params.textDocument.uri, diagnostics: [] } });
    } else if (method === "textDocument/didOpen" || method === "textDocument/didChange") {
      assert.ok(ready, "document synchronization before initialization");
      const doc = params.textDocument;
      const text = doc.text ?? params.contentChanges[0].text;
      if (method === "textDocument/didChange") assert.notEqual(documents.get(doc.uri)?.text, text, "unchanged text must not send didChange");
      documents.set(doc.uri, { version: doc.version, text });
      if (!mode.startsWith("pull") && mode !== "silent" && mode !== "lua-silent") {
        const current = documents.get(doc.uri);
        const fingerprint = JSON.stringify(diagnostics(current.text));
        if (["suppressed", "suppressed-unversioned"].includes(mode) && reported.get(doc.uri) === fingerprint) return;
        reported.set(doc.uri, fingerprint);
        send({ method: "textDocument/publishDiagnostics", params: {
          uri: doc.uri, diagnostics: diagnostics(current.text),
          ...((["unversioned", "suppressed-unversioned"].includes(mode) || (mode === "mixed-versions" && diagnostics(current.text).length === 0)) ? {} : { version: current.version }),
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
    const config = (server) => fs.writeFile(configPath, JSON.stringify({ version: 1, servers: [server].flat() }));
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
      const lifecycle = [];
      const waiters = new Set();
      const waitStatus = (state) => {
        if (lifecycle.some((event) => event.state === state)) return Promise.resolve();
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => { waiters.delete(listener); reject(new Error(`Missing LSP status: ${state}`)); }, 2000);
          const listener = (event) => { if (event.state === state) { clearTimeout(timeout); waiters.delete(listener); resolve(); } };
          waiters.add(listener);
        });
      };
      extension({
        events: { on() { return () => {}; }, emit(name, event) {
          if (name === "local-lsp/status/v1" && event.change) {
            lifecycle.push(event.change);
            for (const fn of waiters) fn(event.change);
          }
        } },
        registerMessageRenderer() {}, registerTool(tool) { tools.set(tool.name, tool); },
        on(name, handler) { handlers.set(name, handler); },
      });
      const check = async () => (await tools.get("lsp_diagnostics").execute(
        "test", { path: file }, undefined, undefined, ctx,
      )).content.map((item) => item.text).join("\n");
      await handlers.get("session_start")?.({}, ctx);
      try { await exercise(check, tools, lifecycle, waitStatus); }
      finally { await handlers.get("session_shutdown")(); }
    }
    await runServer(fake("delayed-start"), async (check, _tools, lifecycle) => {
      await fs.writeFile(file, "bad");
      const pending = check();
      assert.equal(lifecycle.filter((event) => event.state === "attached").length, 0);
      await pending;
      await check();
      assert.deepEqual(lifecycle.map((event) => event.state), ["attached"], "diagnostic refresh isn't detach/attach");
    });
    await runServer(fake("exit-on-symbols"), async (_check, tools, lifecycle, waitStatus) => {
      await tools.get("lsp_symbols").execute("test", { path: file }, undefined, undefined, ctx);
      await waitStatus("detached");
      assert.deepEqual(lifecycle.map((event) => event.state), ["attached", "detached"]);
    });
    console.log("PASS lifecycle: initialize ready once, diagnostic refresh stays attached, transport exit detaches once");
    for (const mode of ["pull", "push", "out-of-order", "suppressed", "suppressed-unversioned", "unversioned", "mixed-versions", "delayed-start", "config"]) {
      const server = mode === "config" ? { ...fake(mode), settings: { Lua: { runtime: { version: "Lua 5.1" } } } } : fake(mode);
      await runServer(server, async (check, tools) => {
        if (mode === "delayed-start") {
          await fs.writeFile(file, "bad");
          await Promise.all([1, 2].map(() => tools.get("lsp_symbols").execute("test", { path: file }, undefined, undefined, ctx)));
        }
        await fs.writeFile(file, "bad");
        assert.match(await check(), /fixture diagnostic/, mode);
        // External shell edits never pass through Pi's write/edit hooks.
        execFileSync("/bin/sh", ["-c", 'printf clean > "$1"', "sh", file]);
        assert.match(await check(), /ℹ️ fixture: no diagnostics reported in the current snapshot/, mode);
        await fs.writeFile(file, "bad again");
        assert.match(await check(), /fixture diagnostic/, mode);
        // Reuse a labeled snapshot without manufacturing a changed version.
        const repeated = await check();
        assert.match(repeated, /fixture diagnostic/, mode);
        if (!mode.startsWith("pull")) assert.match(repeated, /Cached snapshot/);
        await fs.writeFile(file, "bad again\n");
        assert.match(await check(), /fixture diagnostic/, mode);
        // Also exercise suppressed errors-to-clean and repeated clean results.
        await fs.writeFile(file, "clean again");
        assert.match(await check(), /no diagnostics reported in the current snapshot/, mode);
        assert.match(await check(), /no diagnostics reported in the current snapshot/, mode);
        await fs.writeFile(file, "clean again but changed");
        assert.match(await check(), /no diagnostics reported in the current snapshot/, mode);
      });
      console.log(`PASS ${mode}: bad → external shell clean → bad → repeated check`);
    }
    for (const mode of ["silent", "pull-silent", "pull-unchanged"]) {
      await runServer(fake(mode), async (check) => {
        const start = Date.now();
        const result = await check();
        assert.doesNotMatch(result, /✅/);
        assert.match(result, /unavailable|no response|timed out/);
        assert.ok(Date.now() - start < 4000, mode);
      });
      console.log(`PASS ${mode}: bounded explicit unavailable, never clean`);
    }
    await runServer(fake("lua-silent"), async (check) => {
      const result = await check();
      assert.match(result, /no diagnostic report received/);
      assert.match(result, /clean files may be silent/);
      assert.doesNotMatch(result, /✅|unavailable/);
    });
    console.log("PASS LuaLS silent-clean behavior: explicitly no report, never certified clean");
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
    await fs.writeFile(path.join(cwd, "pyrefly.toml"), "");
    await fs.writeFile(path.join(cwd, "go.mod"), "module example.com/pi-lsp-probe\n\ngo 1.23\n");
    await fs.writeFile(path.join(cwd, "Cargo.toml"), '[package]\nname = "pi-lsp-probe"\nversion = "0.1.0"\nedition = "2021"\n');
    await fs.mkdir(path.join(cwd, "src"));
    await fs.writeFile(path.join(cwd, ".luau-lsp.json"), "{}\n");
    const fixtures = [
      ["pyrefly", ".py", 'value: int = "wrong"\n', 'value: int = 1\n', /not assignable|bad-assignment/i],
      ["ruff", ".py", "import os\n", 'print("clean")\n', /F401|imported but unused/],
      ["bash-language-server", ".sh", "#!/bin/bash\nif then\n", "#!/bin/bash\nprintf '%s\\n' clean\n", /parse|expected|then/i],
      ["json-language-server", ".json", '{"broken": }', '{"fixed": true}', /Value expected/],
      ["lua-language-server", ".lua", "local value = missing_global\nreturn value\n", "local value = 1\nreturn value\n", /missing_global/],
      ["clangd", ".cpp", 'int main() { int x = "wrong"; return x; }\n', "int main() { return 0; }\n", /cannot initialize|incompatible/i],
      ["gopls", ".go", 'package probe\nvar value int = "wrong"\n', "package probe\nvar value int = 1\n", /cannot use|cannot convert/i],
      ["rust-analyzer", ".rs", 'pub fn f() -> i32 { "wrong" }\n', "pub fn f() -> i32 { 1 }\n", /expected i32|mismatched types|type mismatch/i, "src/lib.rs"],
      ["luau-lsp", ".luau", '--!strict\nlocal value: number = "wrong"\nreturn value\n', "--!strict\nlocal value: number = 1\nreturn value\n", /could not be converted|type mismatch|not compatible|cannot be converted|expected this to be/i, "init.luau"],
      ["omniwm-shell-luau-lsp", ".luau", '--!strict\nlocal value: number = "wrong"\nreturn value\n', "--!strict\nlocal value: number = 1\nreturn value\n", /could not be converted|type mismatch|not compatible|cannot be converted|expected this to be/i, "shell.luau"],
      ["typescript-language-server", ".ts", 'export const value: number = "wrong";\n', "export const value: number = 1;\n", /not assignable/],
      ["yaml-language-server", ".yaml", "value: [\n", "value: 1\n", /flow (?:sequence|collection)|end of the stream|expected/i],
      ["taplo", ".toml", "value = [\n", "value = 1\n", /unexpected EOF|expected/],
    ];
    assert.deepEqual(fixtures.map(([id]) => id).sort(), configured.servers.filter((server) => server.enabled !== false).map((server) => server.id).sort());
    const failures = [];
    const primary = new Set(["lua-language-server", "typescript-language-server", "pyrefly", "ruff", "bash-language-server"]);
    for (const [id, extension, bad, good, diagnosticPattern, filename] of fixtures) {
      const server = configured.servers.find((server) => server.id === id);
      assert.ok(server, `Missing real server configuration: ${id}`);
      const executable = resolveExecutable(server.bin, cwd);
      if (!existsSync(executable)) { console.log(`SKIP ${id}: Mason binary missing`); continue; }
      file = path.join(cwd, filename ?? `example${extension}`);
      try {
        await runServer(server, async (check) => {
          if (primary.has(id)) {
            await fs.writeFile(file, good);
            const coldClean = await check();
            assert.match(coldClean, /no diagnostics reported in the current snapshot/);
            if (id === "lua-language-server") assert.match(coldClean, /Server snapshot for document version/);
          }
          await fs.writeFile(file, bad);
          let initial = await check();
          // Rust Analyzer initializes RPC before it finishes loading Cargo.
          // Exercise the real project's diagnostics after startup settles.
          if (id === "rust-analyzer") {
            const deadline = Date.now() + 15_000;
            while (!diagnosticPattern.test(initial) && Date.now() < deadline) {
              await new Promise((resolve) => setTimeout(resolve, 300));
              initial = await check();
            }
          }
          assert.match(initial, diagnosticPattern);
          assert.doesNotMatch(initial, /unavailable|no response|timed out/);
          const repeated = await check();
          assert.match(repeated, diagnosticPattern);
          assert.doesNotMatch(repeated, /unavailable|timed out/);
          await fs.writeFile(file, bad + "\n");
          const whitespace = await check();
          assert.match(whitespace, diagnosticPattern);
          assert.doesNotMatch(whitespace, /unavailable|timed out/);
          execFileSync("/bin/sh", ["-c", 'printf "%s" "$2" > "$1"', "sh", file, good]);
          assert.match(await check(), new RegExp(`ℹ️ ${id}: no diagnostics reported in the current snapshot`));
          if (primary.has(id)) {
            await fs.writeFile(file, good + "\n");
            const cleanAgain = await check();
            assert.match(cleanAgain, /no diagnostics reported in the current snapshot/);
            assert.doesNotMatch(cleanAgain, /unavailable|timed out|transient teardown/);
          }
          await fs.writeFile(file, bad);
          const again = await check();
          assert.match(again, diagnosticPattern);
          assert.doesNotMatch(again, /unavailable|no fresh response|timed out/);
        });
        console.log(`PASS real configured ${id}: bad → repeated → whitespace → external shell clean → bad`);
      } catch (error) {
        failures.push(id);
        console.error(`FAIL ${id}: ${error.message}`);
      } finally {
        await fs.rm(file, { force: true });
      }
    }
    file = path.join(cwd, "paired.py");
    const python = configured.servers.filter(({ id }) => ["pyrefly", "ruff"].includes(id));
    await runServer(python, async (check) => {
      await fs.writeFile(file, 'import os\nvalue: int = "wrong"\n');
      const broken = await check();
      assert.match(broken, /F401|imported but unused/);
      assert.match(broken, /bad-assignment|not assignable/);
      await fs.writeFile(file, "value: int = 1\n");
      const clean = await check();
      for (const { id } of python) assert.match(clean, new RegExp(`${id}: no diagnostics reported`));
    });
    console.log("PASS Python with both registered servers on one file");
    file = path.join(cwd, "disabled.lua");
    await fs.writeFile(path.join(cwd, ".luarc.json"), '{"diagnostics.enable":false}');
    await fs.writeFile(file, "return 1\n");
    await runServer(configured.servers.find((s) => s.id === "lua-language-server"), async (check) => {
      const result = await check();
      assert.match(result, /no diagnostic report received/);
      assert.doesNotMatch(result, /no diagnostics reported in the current snapshot/);
    });
    console.log("PASS LuaLS does not certify a file when diagnostics are disabled");
    assert.deepEqual(failures, [], "one or more configured server fixtures failed");
    file = path.resolve(__dirname, "../../.config/rex/init.lua");
    await runServer(configured.servers.find((s) => s.id === "lua-language-server"), async (check) => {
      for (let i = 0; i < 2; i++) {
        const result = await check();
        assert.doesNotMatch(result, /redundant-parameter|This function expects|unavailable|timed out/);
        assert.match(result, /no diagnostics reported in the current snapshot/);
      }
    });
    const rexLog = path.join(directory, "rex-luals-check");
    const luaServer = configured.servers.find((s) => s.id === "lua-language-server");
    execFileSync(resolveExecutable(luaServer.bin, ctx.cwd), [
      `--check=${path.dirname(file)}`, `--logpath=${rexLog}`, "--check_format=json",
    ], { timeout: 30000, stdio: "pipe" });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(rexLog, "check.json"), "utf8")), []);
    console.log("PASS real Rex config: standalone LuaLS reports no problems; repeated Pi checks work");
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
    Object.assign(process.env, oldEnv);
    await fs.rm(directory, { recursive: true, force: true });
  }
}
