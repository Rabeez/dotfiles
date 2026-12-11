import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { providerQuotaWindows } from "./provider-usage.ts";

// Publish only figures already displayed by the interactive Pi footer. The
// restricted editor RPC process does not load this extension or read credentials.
let queue = Promise.resolve();
export function publishQuotaSnapshot(provider: string, model: string, windows: ReturnType<typeof providerQuotaWindows>) {
  if (provider === "no-provider" || model === "no-model") return;
  const observed = Math.floor(Date.now() / 1000);
  const dir = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "pi-workbench", "quota-v1");
  const key = createHash("sha256").update(`${provider}\n${model}`).digest("hex");
  const file = join(dir, `${key}.json`);
  const tmp = `${file}.${randomUUID()}.tmp`;
  queue = queue.then(async () => {
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(tmp, JSON.stringify({ version: 1, provider, model, observed, windows }), { mode: 0o600, flag: "wx" });
      await rename(tmp, file);
    } catch {
      await unlink(tmp).catch(() => {});
    }
  });
  return queue;
}
