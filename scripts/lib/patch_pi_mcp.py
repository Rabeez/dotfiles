"""Read-only Pi MCP lifecycle bridge; exact sources only, no connector replacement."""
import hashlib
import json
import sys
from pathlib import Path

SOURCE = "dist/extensions/mcp/index.js"
# Both releases use the same bridge anchors but ship different sources and CLI chunks.
REVIEWED = {
    "1.6.1": {
        SOURCE: "c6a894092332186687a19a4699bcf9d333307531b0c670ee19823f9787c44ef3",
        "dist/bundle/chunks/chunk-ORY5MLDF.js": "969756eea20f331cfde2aed70ecd1deb4c78df5ac678715180d0ce4a5d65093e",
    },
    "1.10.0": {
        SOURCE: "fb6595feaa7d5f7e11cb56293e19dd81d7584b3846832f6b516bdef17ffd0f78",
        "dist/bundle/chunks/chunk-A6IMDCBN.js": "2175d4ef778df5a818e2a7a6a167f53d594c4d704a1b38a0589bee58a5f5abe6",
    },
}
EMIT = 'if(!session.signal.aborted)try{pi.events.emit("local-mcp/status/v1",{version:1,servers:servers.map(server=>({name:server.entry.name,enabled:server.entry.config.enabled!==false,state:server.entry.config.enabled===false?"disabled":server.connection?.state??"starting",toolCount:server.connection?.tools.length??0,hasResources:server.connection?.hasResources??false}))})}catch{}'
PATCHES = {
    SOURCE: [
        ('        const listeners = new Set();', '        const listeners = new Set();\n        let statusOff;'),
        ('        const emitChange = () => {', '        const emitChange = () => {\n            ' + EMIT),
        ('        pi.on("session_start", (_event, ctx) => {', '        pi.on("session_start", (_event, ctx) => {\n            statusOff?.();\n            statusOff = pi.events.on("local-mcp/status-request/v1", () => emitChange());'),
        ('        pi.on("session_shutdown", async () => {', '        pi.on("session_shutdown", async () => {\n            statusOff?.();\n            statusOff = undefined;'),
    ],
    "bundle": [
        ('listeners=new Set,emitChange=()=>{for(let listener of listeners)listener()}', 'listeners=new Set,statusOff,emitChange=()=>{' + EMIT + ';for(let listener of listeners)listener()}'),
        ('pi.on("session_start",(_event,ctx)=>{let loaded=(options.loadConfig??defaultLoadConfig)(ctx);', 'pi.on("session_start",(_event,ctx)=>{statusOff?.();statusOff=pi.events.on("local-mcp/status-request/v1",()=>emitChange());let loaded=(options.loadConfig??defaultLoadConfig)(ctx);'),
        ('pi.on("session_shutdown",async()=>{session.abort();let closing=connections();', 'pi.on("session_shutdown",async()=>{statusOff?.();statusOff=void 0;session.abort();let closing=connections();'),
    ],
}


def transform(text, edits, reverse=False):
    for before, after in reversed(edits) if reverse else edits:
        old, new = (after, before) if reverse else (before, after)
        if text.count(old) != 1:
            raise ValueError("MCP bridge anchor mismatch; refusing to change host")
        text = text.replace(old, new, 1)
    return text


def patch_package(root, *, check=False):
    root = Path(root)
    meta = json.loads((root / "package.json").read_text())
    hashes = REVIEWED.get(meta.get("version"))
    if meta.get("name") != "@earendil-works/pi-coding-agent" or hashes is None:
        raise ValueError(f"MCP status bridge supports only reviewed Pi versions ({', '.join(REVIEWED)}); review after upgrade")
    pending = {}
    for name, digest in hashes.items():
        edits = PATCHES[SOURCE if name == SOURCE else "bundle"]
        text = (root / name).read_text()
        original = text if hashlib.sha256(text.encode()).hexdigest() == digest else transform(text, edits, reverse=True)
        if hashlib.sha256(original.encode()).hexdigest() != digest:
            raise ValueError(f"Unknown MCP host source: {name}")
        updated = transform(original, edits)
        if text != updated:
            pending[name] = updated
    # All files verified before any write. Unknown host changes remain untouched.
    if not check:
        for name, text in pending.items():
            (root / name).write_text(text)
    return len(pending)


if __name__ == "__main__":
    try:
        if sys.argv[1] == "--check":
            patch_package(sys.argv[2], check=True)
            print("Pi MCP bridge: compatible")
        else:
            print(f"Pi MCP lifecycle bridge: {patch_package(sys.argv[1])} files updated")
    except (ValueError, OSError, IndexError) as error:
        sys.exit(str(error))
