"""Local compatibility patch for pi-lsp 0.1.7; rerun after every install.

Only exact upstream or exact locally patched files are accepted. Unknown versions
or source changes fail before writing anything, rather than silently mispatching.
Runtime toggles contain booleans only; upstream project trust remains mandatory.
"""

import hashlib
import json
import sys
from pathlib import Path

HASHES = {
    "extensions/pi-lsp/index.ts": "72e7a1f7277f14d8fc9410828bc48b80553f7ad9cbd9eb46d5fc5a24c70d9222",
    "extensions/_shared/config.ts": "2a2f9835b3b06d006db0ec8dd7866aa28e080faf02337354fa123b8b8b6eabbc",
    "extensions/_shared/trust.ts": "a8530ed3ce2b93516439372a611268f2d96db21da728a45a389da96faefc891b",
}

AGENT_DIR = "process.env.PI_CODING_AGENT_DIR ?? process.env.PI_AGENT_DIR ??"

FRESH_DIAGNOSTICS = """
  async freshDiagnostics(file: string, languageId: string, text: string, signal?: AbortSignal): Promise<Diagnostic[]> {
    await this.ensureStarted(signal);
    this.diagnostics.clear(this.server.id, this.root, file);
    const doc = await this.openOrChange(file, languageId, text, signal);
    await this.didSave(file);
    const waitMs = Math.max(100, Math.min(30_000, this.server.diagnosticsWaitMs ?? DEFAULT_DIAGNOSTICS_WAIT_MS));
    if (signal?.aborted) throw new Error("aborted");
    if (this.capabilities?.diagnosticProvider) {
      const provider = this.capabilities.diagnosticProvider;
      const report = await withTimeout(
        this.connection!.sendRequest("textDocument/diagnostic", {
          textDocument: { uri: doc.uri },
          ...(typeof provider === "object" && provider.identifier ? { identifier: provider.identifier } : {}),
        }),
        waitMs,
        `${this.server.id}: pull diagnostics (no fresh response)`,
      ) as { kind?: string; items?: Diagnostic[] };
      if (signal?.aborted) throw new Error("aborted");
      if (this.documents.get(file)?.version !== doc.version) throw new Error("document changed during diagnostics; retry");
      if (report?.kind !== "full" || !Array.isArray(report.items)) {
        throw new Error("diagnostics unavailable: expected a full pull report");
      }
      this.diagnostics.set(this.server.id, this.root, doc.uri, report.items, doc.version);
      return report.items;
    }
    const deadline = Date.now() + waitMs;
    do {
      if (signal?.aborted) throw new Error("aborted");
      if (this.isUnavailable) throw new Error(this.reason);
      if (this.documents.get(file)?.version !== doc.version) throw new Error("document changed during diagnostics; retry");
      const entry = this.diagnostics.get(this.server.id, this.root, file);
      if (entry?.version === doc.version) return entry.diagnostics;
      await delay(Math.min(25, Math.max(1, deadline - Date.now())), signal);
    } while (Date.now() < deadline);
    throw new Error(`diagnostics unavailable: no version-matched response for version ${doc.version} within ${waitMs}ms (unversioned pushes cannot prove freshness)`);
  }
"""

RUNTIME_CONFIG = """
  // Apply only boolean runtime overrides, after project configuration trust.
  // Never allow this file to introduce commands or untrusted project settings.
  try {
    const runtime = JSON.parse(await fs.readFile(path.join(defaultAgentDir(), "lsp.runtime.json"), "utf8"));
    if (runtime.version !== 1 || !asObject(runtime.enabled) ||
        Object.values(runtime.enabled).some((value) => typeof value !== "boolean")) {
      throw new Error("expected version 1 and boolean enabled overrides");
    }
    for (const layer of layers) {
      layer.items = layer.items.map((item) => ({
        ...item,
        enabled: Object.hasOwn(runtime.enabled, item.id) ? runtime.enabled[item.id] : item.enabled,
      })).filter((item) => item.enabled === false || item.bin.trim() !== "");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      return { items: [], layers, warnings: [...warnings, `Invalid LSP runtime overrides: ${(error as Error).message}`] };
    }
  }
"""

PATCHES = {
    "extensions/pi-lsp/index.ts": [
        (
            """    if (diagnostics.length === 0) {
      this.diagnostics.delete(key);
      return;
    }
""",
            "    // Keep empty reports: a fresh clear is different from no response.\n",
        ),
        (
            "  get(serverId: string, root: string, file: string): StoredDiagnostics | undefined {",
            """  clear(serverId: string, root: string, file: string): void {
    this.diagnostics.delete(this.key(serverId, root, file));
  }

  get(serverId: string, root: string, file: string): StoredDiagnostics | undefined {""",
        ),
        (
            "          publishDiagnostics: {",
            "          diagnostic: { dynamicRegistration: false, relatedDocumentSupport: false },\n          publishDiagnostics: {",
        ),
        (
            "        this.diagnostics.set(this.server.id, this.root, params.uri, params.diagnostics, params.version);",
            """        const doc = this.documents.get(uriToFilePath(params.uri));
        // Ignore old-version clears as well as old-version errors. A push with
        // no version cannot certify the contents of the current disk snapshot.
        if (!doc || params.version !== doc.version) return;
        this.diagnostics.set(this.server.id, this.root, params.uri, params.diagnostics, params.version);""",
        ),
        (
            "  async hover(file: string, line: number, character: number): Promise<unknown> {",
            FRESH_DIAGNOSTICS + "\n  async hover(file: string, line: number, character: number): Promise<unknown> {",
        ),
        (
            '    if (matches.length === 0) return formatWarnings("LSP diagnostics", warnings);',
            '    if (matches.length === 0) return [formatWarnings("LSP diagnostics", warnings), `⚠️ LSP diagnostics unavailable: no matching enabled/trusted server for ${file}`].filter(Boolean).join("\\n\\n");',
        ),
        (
            """        await client.openOrChange(file, languageId, text, ctx.signal);
        await client.didSave(file);
        await delay(match.server.diagnosticsWaitMs ?? DEFAULT_DIAGNOSTICS_WAIT_MS, ctx.signal);
        const entry = this.diagnostics.get(match.server.id, match.root, file);
        lines.push(formatLspDiagnostics(match.server.id, file, entry?.diagnostics ?? [], match.root));""",
            """        const diagnostics = await client.freshDiagnostics(file, languageId, text, ctx.signal);
        lines.push(formatLspDiagnostics(match.server.id, file, diagnostics, match.root));""",
        ),
        (
            """  diagnosticsForPath(ctx: ExtensionContext, inputPath: string): string {
    const file = toAbsolutePath(inputPath, ctx.cwd);
    const entries = this.diagnostics.getAllForFile(file);
    if (entries.length === 0) return `LSP diagnostics:\\n\\n✅ no diagnostics recorded for ${file}`;
    return joinSections(
      "LSP diagnostics",
      entries.map((entry) => formatLspDiagnostics(entry.serverId, entry.file, entry.diagnostics, entry.root)),
    );
  }""",
            """  async diagnosticsForPath(ctx: ExtensionContext, inputPath: string): Promise<string> {
    return this.updateDiagnosticsForFile(ctx, toAbsolutePath(inputPath, ctx.cwd));
  }""",
        ),
        (
            'description: "Return latest LSP diagnostics collected for a file."',
            'description: "Read the file from disk and request fresh LSP diagnostics; report unavailable when freshness cannot be confirmed."',
        ),
        (
            "return textToolResult(manager.diagnosticsForPath(ctx, params.path));",
            "return textToolResult(await manager.diagnosticsForPath({ ...ctx, signal }, params.path));",
        ),
        # Remove abort listeners once each polling delay completes.
        (
            "    const timeout = setTimeout(resolve, ms);",
            """    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);""",
        ),
    ],
    "extensions/_shared/config.ts": [
        ("process.env.PI_AGENT_DIR ??", AGENT_DIR),
        (
            "  return { items: mergeLayers(layers), layers, warnings };",
            RUNTIME_CONFIG + "\n  return { items: mergeLayers(layers), layers, warnings };",
        ),
    ],
    "extensions/_shared/trust.ts": [
        ("process.env.PI_AGENT_DIR ??", AGENT_DIR),
    ],
}


# Keep the original edit sequence as a checksum-verified migration path for
# machines that already installed the first compatibility patch.
LEGACY_PATCHES = PATCHES

SNAPSHOT_DIAGNOSTICS = r"""
  private readonly diagnosticJobs = new Map<string, Promise<{ diagnostics: Diagnostic[]; note: string; received?: boolean }>>();
  private versionedPush = false;
  private silentCleanPush = false;

  async freshDiagnostics(file: string, languageId: string, text: string, signal?: AbortSignal): Promise<{ diagnostics: Diagnostic[]; note: string; received?: boolean }> {
    // Serialize explicit checks of one document. Other tools may still change
    // it; readDiagnostics detects that instead of returning a stale success.
    const previous = this.diagnosticJobs.get(file) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(() => this.readDiagnostics(file, languageId, text, signal));
    this.diagnosticJobs.set(file, task);
    try { return await task; }
    finally { if (this.diagnosticJobs.get(file) === task) this.diagnosticJobs.delete(file); }
  }

  private async readDiagnostics(file: string, languageId: string, text: string, signal?: AbortSignal): Promise<{ diagnostics: Diagnostic[]; note: string; received?: boolean }> {
    await this.ensureStarted(signal);
    if (signal?.aborted) throw new Error("aborted");
    const existing = this.documents.get(file);
    const unchanged = existing?.text === text;
    let doc = await this.openOrChange(file, languageId, text, signal);
    await this.didSave(file);
    const waitMs = Math.max(100, Math.min(30_000, this.server.diagnosticsWaitMs ?? DEFAULT_DIAGNOSTICS_WAIT_MS));
    const validate = () => {
      if (signal?.aborted) throw new Error("aborted");
      if (this.isUnavailable) throw new Error(this.reason);
      if (this.documents.get(file)?.version !== doc.version) throw new Error("document changed during diagnostics; retry");
    };
    if (this.capabilities?.diagnosticProvider) {
      const provider = this.capabilities.diagnosticProvider;
      const report = await withTimeout(
        this.connection!.sendRequest("textDocument/diagnostic", {
          textDocument: { uri: doc.uri },
          ...(typeof provider === "object" && provider.identifier ? { identifier: provider.identifier } : {}),
        }),
        waitMs,
        `${this.server.id}: pull diagnostics (no response)`,
      ) as { kind?: string; items?: Diagnostic[] };
      validate();
      if (report?.kind !== "full" || !Array.isArray(report.items)) {
        throw new Error("diagnostics unavailable: expected a full pull report");
      }
      this.diagnostics.set(this.server.id, this.root, doc.uri, report.items, doc.version);
      return { diagnostics: report.items, note: "Pull snapshot; background analysis may still update it." };
    }
    const describe = (entry: StoredDiagnostics, cached: boolean) => ({
      diagnostics: entry.diagnostics,
      note: cached
        ? "Cached snapshot for unchanged file contents; workspace dependencies may have changed."
        : entry.version === undefined
          ? "Unversioned server snapshot (best effort, not version-certified)."
          : `Server snapshot for document version ${doc.version}.`,
    });
    const cached = this.diagnostics.get(this.server.id, this.root, file);
    if (unchanged && cached && (cached.version === undefined || cached.version === doc.version)) {
      validate();
      return describe(cached, true);
    }
    // Some push servers suppress identical diagnostic sets even when text
    // changed (e.g. whitespace). One bounded close/open refresh makes a
    // versioned server republish instead of fabricating a new certificate.
    for (let attempt = 0; attempt < 2; attempt++) {
      const deadline = Date.now() + waitMs;
      let observed: StoredDiagnostics | undefined;
      let quietSince = Date.now();
      do {
        validate();
        const entry = this.diagnostics.get(this.server.id, this.root, file);
        if (entry && (entry.version === undefined || entry.version === doc.version)) {
          if (observed !== entry) { observed = entry; quietSince = Date.now(); }
          // An unversioned clear immediately after didClose can be teardown,
          // not the reopened file's result. Give a versioned replacement the
          // entire retry window; never present that clear as certified clean.
          if (!(attempt === 1 && entry.version === undefined) &&
              Date.now() - quietSince >= Math.min(250, waitMs / 2)) return describe(entry, false);
        }
        await delay(Math.min(25, Math.max(1, deadline - Date.now())), signal);
      } while (Date.now() < deadline);
      if (observed) {
        validate();
        const result = describe(observed, false);
        if (attempt === 1 && observed.version === undefined) {
          result.note = "Unversioned snapshot after close/open; may be a transient teardown clear. Background analysis may still update it.";
        }
        return result;
      }
      if (attempt !== 0 || !this.versionedPush) break;
      await this.connection!.sendNotification("textDocument/didClose", { textDocument: { uri: doc.uri } });
      this.diagnostics.clear(this.server.id, this.root, file);
      doc = this.documents.change(file, text);
      await this.connection!.sendNotification(DidOpenTextDocumentNotification.method, {
        textDocument: { uri: doc.uri, languageId: doc.languageId, version: doc.version, text: doc.text },
      });
      await this.didSave(file);
    }
    if (this.silentCleanPush) {
      // LuaLS intentionally emits no first report when its diagnostic set is
      // empty. Silence is not an RPC failure, nor proof of completed analysis.
      return { diagnostics: [], received: false, note: "LuaLS did not publish a report; clean files may be silent. This does not certify completed analysis." };
    }
    throw new Error(`diagnostics unavailable: no server snapshot for document version ${doc.version} within the bounded refresh window`);
  }
"""

PROTOCOL_FIXES = [
    (FRESH_DIAGNOSTICS, SNAPSHOT_DIAGNOSTICS),
    (
        "    this.capabilities = initializeResult.capabilities;",
        """    this.capabilities = initializeResult.capabilities;
    this.silentCleanPush = initializeResult.serverInfo?.name === "sumneko.lua";""",
    ),
    (
        "    if (this.connection && !this.unavailableReason) return;\n",
        "    // A connection exists before initialize completes; every caller must await it.\n",
    ),
    (
        "      env: this.command.env ? { ...process.env, ...this.command.env } : process.env,",
        """      // Mason servers need companion binaries (e.g. ShellCheck) on PATH.
      // An explicitly configured PATH still wins.
      env: { ...process.env, PATH: `${path.dirname(this.command.bin)}${path.delimiter}${process.env.PATH ?? ""}`, ...this.command.env },""",
    ),
    (
        """        // Ignore old-version clears as well as old-version errors. A push with
        // no version cannot certify the contents of the current disk snapshot.
        if (!doc || params.version !== doc.version) return;""",
        """        if (!doc) return;
        // version is optional in LSP. Reject explicit stale/future versions,
        // but retain useful unversioned reports with best-effort provenance.
        if (params.version !== undefined) {
          this.versionedPush = true;
          if (params.version !== doc.version) return;
        }
        // LuaLS also sends ordinary clean reports without a version even
        // after versioned errors. Preserve them, with explicit provenance.""",
    ),
    (
        """      return items.map(() => this.server.settings ?? {});""",
        """      return items.map((item) => {
        const section = (item as { section?: string } | null)?.section;
        let value: unknown = this.server.settings ?? null;
        for (const key of section?.split(".").filter(Boolean) ?? []) {
          value = value && typeof value === "object" ? (value as Record<string, unknown>)[key] ?? null : null;
        }
        return value;
      });""",
    ),
    (
        """    if (!existing) {
      const doc = this.documents.open(file, languageId, text);""",
        """    if (!existing) {
      this.diagnostics.clear(this.server.id, this.root, file);
      const doc = this.documents.open(file, languageId, text);""",
    ),
    (
        """    const doc = this.documents.change(file, text);
    await this.connection.sendNotification(DidChangeTextDocumentNotification.method,""",
        """    if (existing.text === text) return existing;
    this.diagnostics.clear(this.server.id, this.root, file);
    const doc = this.documents.change(file, text);
    await this.connection.sendNotification(DidChangeTextDocumentNotification.method,""",
    ),
    (
        """        const diagnostics = await client.freshDiagnostics(file, languageId, text, ctx.signal);
        lines.push(formatLspDiagnostics(match.server.id, file, diagnostics, match.root));""",
        """        const snapshot = await client.freshDiagnostics(file, languageId, text, ctx.signal);
        const formatted = formatLspDiagnostics(match.server.id, file, snapshot.diagnostics, match.root);
        // A snapshot is not proof that workspace indexing/typechecking settled.
        lines.push(snapshot.received === false
          ? `ℹ️ ${match.server.id}: no diagnostic report received`
          : snapshot.diagnostics.length === 0
            ? `ℹ️ ${match.server.id}: no diagnostics reported in the current snapshot`
            : formatted);
        lines.push(`${match.server.id}: ${snapshot.note}`);""",
    ),
    (
        'description: "Read the file from disk and request fresh LSP diagnostics; report unavailable when freshness cannot be confirmed."',
        'description: "Read disk and obtain an LSP diagnostic snapshot. Label cached/unversioned results; do not equate an empty snapshot with completed workspace analysis."',
    ),
    (
        """    connection?.dispose();

    if (child && !child.killed) {""",
        """    connection?.dispose();
    // Server helpers/grandchildren can inherit these pipes. Closing the
    // transport prevents their open descriptors from keeping Pi alive.
    child?.stdin.destroy();
    child?.stdout.destroy();
    child?.stderr.destroy();

    if (child && !child.killed) {""",
    ),
    (
        '        if (!child.killed) child.kill("SIGKILL");',
        '        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");',
    ),
]

PATCHES = {
    name: edits + (PROTOCOL_FIXES if name == "extensions/pi-lsp/index.ts" else [])
    for name, edits in LEGACY_PATCHES.items()
}


# Migrate the exact v2 snapshot patch as well as the original strict v1 patch.
PRE_REFRESH_PATCHES = PATCHES
PUSH_REFRESH_FIXES = [
    (
        "    for (let attempt = 0; attempt < 2; attempt++) {\n      const deadline = Date.now() + waitMs;",
        "    let orderedRefresh = false;\n    for (let attempt = 0; attempt < 2; attempt++) {\n      const deadline = Date.now() + waitMs;",
    ),
    (
        "if (!(attempt === 1 && entry.version === undefined) &&",
        "if (!(attempt === 1 && entry.version === undefined && !orderedRefresh) &&",
    ),
    (
        "if (attempt === 1 && observed.version === undefined) {",
        "if (attempt === 1 && observed.version === undefined && !orderedRefresh) {",
    ),
    (
        '      if (attempt !== 0 || !this.versionedPush) break;\n      await this.connection!.sendNotification("textDocument/didClose", { textDocument: { uri: doc.uri } });\n      this.diagnostics.clear(this.server.id, this.root, file);',
        """      if (attempt !== 0 || (this.silentCleanPush && !this.versionedPush)) break;
      // TypeScript suppresses empty->empty reports and publishes without a
      // version. Refresh unversioned servers too; never mistake didClose's
      // empty teardown notification for the reopened document's diagnostics.
      await this.connection!.sendNotification("textDocument/didClose", { textDocument: { uri: doc.uri } });
      if (this.capabilities?.documentSymbolProvider) {
        try {
          await withTimeout(this.connection!.sendRequest(DocumentSymbolRequest.method, {
            textDocument: { uri: doc.uri },
          }), waitMs, `${this.server.id}: close-ordering barrier`);
          orderedRefresh = true;
        } catch (error) {
          // A JSON-RPC response error still passed the ordered close. A local
          // timeout/transport failure did not; retain the teardown caveat.
          orderedRefresh = typeof (error as { code?: unknown })?.code === "number";
        }
      }
      validate();
      this.diagnostics.clear(this.server.id, this.root, file);""",
    ),
]
PATCHES = {
    name: edits + (PUSH_REFRESH_FIXES if name == "extensions/pi-lsp/index.ts" else [])
    for name, edits in PRE_REFRESH_PATCHES.items()
}


# Observable lifecycle, not process-name/tool-result heuristics. Preserve the
# exact pre-lifecycle patch as a verified migration path.
PRE_LIFECYCLE_PATCHES = PATCHES
LIFECYCLE_FIXES = [
    ('  private stderrTail = "";', '  private stderrTail = "";\n  private lifecycleState = "starting";\n  private stopping = false;'),
    ("    private readonly diagnostics: DiagnosticsStore,\n  ) {}", "    private readonly diagnostics: DiagnosticsStore,\n    private readonly onStatus: (event: any) => void = () => {},\n  ) {}\n\n  private publish(state: string, reason: string): void {\n    if (this.lifecycleState === state) return;\n    if (this.lifecycleState === 'detached' && state === 'failed') return;\n    this.lifecycleState = state;\n    try { this.onStatus({ serverId: this.server.id, root: this.root, state, reason }); } catch {}\n  }"),
    ('    this.startPromise ??= this.start(signal);', '    this.startPromise ??= this.start(signal).catch((error) => {\n      this.unavailableReason ??= String(error);\n      if (!this.stopping) this.publish(this.lifecycleState === "attached" ? "detached" : "failed", "initialize-error");\n      throw error;\n    });'),
    ('    child.on("exit", (code, sig) => {', '    child.on("exit", (code, sig) => {\n      if (!this.stopping) this.publish(this.lifecycleState === "attached" ? "detached" : "failed", "exit");'),
    ('    this.registerHandlers(connection);\n    connection.listen();', '    this.registerHandlers(connection);\n    connection.onClose(() => {\n      this.unavailableReason ??= `${this.server.id}: transport closed`;\n      if (!this.stopping) this.publish(this.lifecycleState === "attached" ? "detached" : "failed", "transport");\n    });\n    connection.listen();'),
    ('    if (signal?.aborted) throw new Error("aborted");\n  }\n\n  private initializeParams()', '    if (signal?.aborted) throw new Error("aborted");\n    if (this.stopping || this.connection !== connection || child.exitCode !== null || this.unavailableReason) throw new Error("LSP closed during initialize");\n    this.publish("attached", "ready");\n  }\n\n  private initializeParams()'),
    ('  async shutdown(): Promise<void> {\n    const connection', '  async shutdown(): Promise<void> {\n    this.stopping = true;\n    this.publish("detached", "shutdown");\n    const connection'),
    ('class LspManager {', 'class LspManager {\n  constructor(private readonly onStatus: (event: any) => void = () => {}) {}'),
    ('      client = new LspClient(server, root, command, this.diagnostics);', '      client = new LspClient(server, root, command, this.diagnostics, (event) => {\n        if (this.clients.get(key) === client) this.onStatus(event);\n      });'),
    ('  const manager = new LspManager();', """  let statusActive = false;
  let statusOff: (() => void) | undefined;
  const serverStates = new Map<string, any>();
  const publishStatus = (change?: any) => {
    if (!statusActive) return;
    try { pi.events.emit("local-lsp/status/v1", { version: 1, servers: [...serverStates.values()], change }); } catch {}
  };
  const manager = new LspManager((event) => {
    if (!statusActive) return;
    serverStates.set(`${event.serverId}\\0${event.root}`, event);
    publishStatus(event);
  });
  pi.on("session_start", () => {
    statusActive = true;
    statusOff?.();
    statusOff = pi.events.on("local-lsp/status-request/v1", () => publishStatus());
    publishStatus();
  });"""),
    ('  pi.on("session_shutdown", async () => {\n    await manager.shutdownAll();', '  pi.on("session_shutdown", async () => {\n    statusActive = false;\n    statusOff?.();\n    statusOff = undefined;\n    await manager.shutdownAll();'),
]
PRE_LUALS_PATCHES = {name: edits + (LIFECYCLE_FIXES if name == "extensions/pi-lsp/index.ts" else []) for name, edits in PRE_LIFECYCLE_PATCHES.items()}
LUALS_CLIENT_INFO = ('      processId: process.pid,\n      rootUri,',
                     '      processId: process.pid,\n      clientInfo: { name: "Pi (pi-lsp)" },\n      rootUri,')
PRE_LUALS_PULL_PATCHES = {
    name: edits + ([LUALS_CLIENT_INFO] if name == "extensions/pi-lsp/index.ts" else [])
    for name, edits in PRE_LUALS_PATCHES.items()
}
PATCHES = {
    name: edits + ([(
        "    if (this.capabilities?.diagnosticProvider) {\n      const provider = this.capabilities.diagnosticProvider;",
        """    // An opt-in LuaLS extension returns a real full result, even for
    // initially clean files that deliberately produce no push diagnostics.
    if (this.silentCleanPush && this.capabilities?.experimental?.piFileDiagnostics === 1) {
      const report = await withTimeout(this.connection!.sendRequest("pi/fileDiagnostics", {
        uri: doc.uri, version: doc.version,
      }), waitMs, `${this.server.id}: document diagnostics (no response)`) as { version?: number; items?: Diagnostic[] } | null;
      validate();
      if (!report || report.version !== doc.version || !Array.isArray(report.items)) {
        return { diagnostics: [], received: false, note: "LuaLS did not complete diagnostics for this document version (it may be skipped or superseded)." };
      }
      return { diagnostics: report.items, note: `Server snapshot for document version ${doc.version}.` };
    }
    if (this.capabilities?.diagnosticProvider) {
      const provider = this.capabilities.diagnosticProvider;""",
    )] if name == "extensions/pi-lsp/index.ts" else [])
    for name, edits in PRE_LUALS_PULL_PATCHES.items()
}

# LuaLS 3.19.2 suppresses nil -> nil in its push provider. The preview
# textDocument/diagnostic only triggers pushes and unconditionally replies
# "unchanged". Add an explicit, versioned request for Pi, leaving other
# clients and the server's normal push/pull caches untouched.
LUALS_PATCHES = {
    "libexec/script/provider/diagnostic.lua": (
        "22526b4c85eac5130f3589beedbc09e5164511ab15d14440f82f5a9e5ef75ef3",
        [(
            "---@param uri uri\nfunction m.resendDiagnostic(uri)",
            """---@async
function m.piFileDiagnostics(uri, version)
    if not files.isOpen(uri) or not isValid(uri) or files.getVersion(uri) ~= version then
        return nil
    end
    local state = files.getState(uri)
    if not state then
        return nil
    end
    local syntax = m.syntaxErrors(uri, state)
    local diags = {}
    local completed = xpcall(core, log.error, uri, false, function (result)
        diags[#diags+1] = buildDiagnostic(uri, result)
    end)
    if not completed or not files.isOpen(uri) or files.getVersion(uri) ~= version then
        return nil
    end
    return { version = version, items = mergeDiags(syntax, diags) or {} }
end

---@param uri uri
function m.resendDiagnostic(uri)""",
        )],
    ),
    "libexec/script/provider/provider.lua": (
        "ed11bdc28f06a7a9469b99cafdc25b782e3b69cd1cc0258a0a3b228dfdae82fc",
        [
            ("        log.debug('Server init', inspect(response))", """        if client.client() == 'Pi (pi-lsp)' then
            response.capabilities.experimental = { piFileDiagnostics = 1 }
        end
        log.debug('Server init', inspect(response))"""),
            ("m.register 'textDocument/diagnostic' {", """m.register 'pi/fileDiagnostics' {
    ---@async
    function (params)
        if client.client() ~= 'Pi (pi-lsp)' then
            return nil
        end
        local uri = files.getRealUri(params.uri)
        workspace.awaitReady(uri)
        return require('provider.diagnostic').piFileDiagnostics(uri, params.version)
    end
}

m.register 'textDocument/diagnostic' {"""),
        ],
    ),
}


def patch_luals(package):
    pending = {}
    for name, (expected, edits) in LUALS_PATCHES.items():
        source = Path(package) / name
        text = source.read_text()
        if digest(text) == expected:
            pending[source] = transform(text, edits)
        else:
            original = transform(text, edits, reverse=True)
            if digest(original) != expected:
                raise ValueError(f"Unsupported LuaLS source: {name}")
    for source, text in pending.items():
        source.write_text(text)
    return len(pending)


def upstream_source(name, text):
    if digest(text) == HASHES[name]:
        return text
    for edits in (PATCHES[name], PRE_LUALS_PULL_PATCHES[name], PRE_LUALS_PATCHES[name], PRE_LIFECYCLE_PATCHES[name], PRE_REFRESH_PATCHES[name], LEGACY_PATCHES[name]):
        try:
            original = transform(text, edits, reverse=True)
        except ValueError:
            continue
        if digest(original) == HASHES[name]:
            return original
    raise ValueError(f"Unexpected pi-lsp source: {name}")



def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def transform(text, edits, reverse=False):
    for before, after in reversed(edits) if reverse else edits:
        old, new = (after, before) if reverse else (before, after)
        if not old or text.count(old) != 1:
            raise ValueError(f"pi-lsp patch anchor mismatch: {old[:100]!r}")
        text = text.replace(old, new, 1)
    return text


def patch_package(package):
    package = Path(package)
    metadata = json.loads((package / "package.json").read_text())
    if metadata.get("name") != "pi-lsp" or metadata.get("version") != "0.1.7":
        raise ValueError("Only pi-lsp@0.1.7 is supported; review the patch for the new version")
    pending = {}
    for name, edits in PATCHES.items():
        text = (package / name).read_text()
        # Accept only exact upstream or known patches; verify all inputs before writes.
        original = upstream_source(name, text)
        patched = transform(original, edits)
        if patched != text:
            pending[name] = patched
    for name, text in pending.items():
        (package / name).write_text(text)
    return len(pending)


if __name__ == "__main__":
    try:
        count = patch_package(sys.argv[1])
        print(f"pi-lsp@0.1.7 compatibility patch: {count} files updated")
        try:
            luals = Path.home() / ".local/share/nvim/mason/packages/lua-language-server"
            if luals.is_dir():
                print(f"LuaLS for Pi: {patch_luals(luals)} files updated")
        except (ValueError, OSError) as error:
            # A new LuaLS must not break Pi setup or be patched blindly.
            print(f"LuaLS completion patch not applied: {error}", file=sys.stderr)
    except (ValueError, OSError, IndexError) as error:
        sys.exit(str(error))
