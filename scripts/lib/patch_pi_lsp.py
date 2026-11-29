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

AGENT_DIR = 'process.env.PI_CODING_AGENT_DIR ?? process.env.PI_AGENT_DIR ??'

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
        if digest(text) == HASHES[name]:
            pending[name] = transform(text, edits)
        else:
            # Reconstruct and checksum upstream, so a marker alone cannot mask drift.
            original = transform(text, edits, reverse=True)
            if digest(original) != HASHES[name]:
                raise ValueError(f"Unexpected pi-lsp source: {name}")
    for name, text in pending.items():
        (package / name).write_text(text)
    return len(pending)


if __name__ == "__main__":
    try:
        count = patch_package(sys.argv[1])
        print(f"pi-lsp@0.1.7 compatibility patch: {count} files updated")
    except (ValueError, OSError, IndexError) as error:
        sys.exit(str(error))
