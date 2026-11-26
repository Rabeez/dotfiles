"""Read-only OpenCode V2 metadata helper. Emits: id<tab>title<tab>directory<tab>updated."""
import json, os, shutil, subprocess, sys
from urllib.parse import quote, urlencode

def get(path, **params):
    cmd = shutil.which(os.environ.get("OPENCODE_BIN", "opencode"))
    if not cmd:
        return None
    query = urlencode({k: v for k, v in params.items() if v is not None})
    if query:
        path += ("&" if "?" in path else "?") + query
    try:
        r = subprocess.run([cmd, "api", "get", path], capture_output=True, text=True, timeout=10)
    except Exception:
        return None
    if r.returncode:
        return None
    try:
        return json.loads(r.stdout)
    except Exception:
        return None

seen = set()
for line in sys.stdin:
    sid = line.strip()
    if not sid or sid in seen or not sid.startswith("ses_"):
        continue
    seen.add(sid)
    data = get(f"/api/session/{quote(sid, safe='')}")
    if not isinstance(data, dict):
        continue
    info = data.get("data", {})
    title = str(info.get("title", "")).replace("\t", " ").replace("\n", " ")
    directory = str((info.get("location") or {}).get("directory", "")).replace("\t", " ").replace("\n", " ")
    updated = str((info.get("time") or {}).get("updated", 0))
    print(f"{sid}\t{title}\t{directory}\t{updated}")
