import { readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { confirmAndSettle } from "./busy.ts";
import type { PaletteItem } from "./catalog.ts";

interface LspServer {
  id: string;
  enabled?: boolean;
  [key: string]: unknown;
}

interface LspConfig {
  version: number;
  servers: LspServer[];
}

type PaletteSelector = (
  ctx: any,
  items: PaletteItem[],
  title?: string,
) => Promise<PaletteItem | undefined>;

export function lspConfigPath(env = process.env): string {
  return join(env.PI_CODING_AGENT_DIR ?? env.PI_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "lsp.json");
}

export const LSP_CONFIG = lspConfigPath();

export function lspRuntimePath(configPath: string): string {
  return join(dirname(configPath), "lsp.runtime.json");
}

async function readOverrides(configPath: string): Promise<Record<string, boolean>> {
  try {
    const runtime = JSON.parse(await readFile(lspRuntimePath(configPath), "utf8"));
    if (runtime.version !== 1 || !runtime.enabled || typeof runtime.enabled !== "object" ||
        Array.isArray(runtime.enabled) || Object.values(runtime.enabled).some((value) => typeof value !== "boolean")) {
      throw new Error("Invalid LSP runtime overrides");
    }
    return runtime.enabled;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function toggleLspServer(
  configPath: string,
  serverId: string,
): Promise<boolean> {
  const config = JSON.parse(await readFile(configPath, "utf8")) as LspConfig;
  const server = config.servers.find((candidate) => candidate.id === serverId);
  if (!server) throw new Error(`Unknown LSP server: ${serverId}`);
  const overrides = await readOverrides(configPath);
  const enabled = !(overrides[serverId] ?? server.enabled ?? true);
  overrides[serverId] = enabled;
  const runtimePath = lspRuntimePath(configPath);
  const temporaryPath = `${runtimePath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify({ version: 1, enabled: overrides }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, runtimePath);
  return enabled;
}

export async function manageLsp(
  ctx: any,
  selectPalette: PaletteSelector,
  configPath = LSP_CONFIG,
): Promise<void> {
  const config = JSON.parse(await readFile(configPath, "utf8")) as LspConfig;
  const overrides = await readOverrides(configPath);
  const items = config.servers.map((server) => ({
    id: server.id,
    label: server.id,
    description: (overrides[server.id] ?? server.enabled) === false
      ? "Enable this language server and reload Pi to make its code lookup and diagnostics available for supported files."
      : "Disable this language server and reload Pi. Code lookup and diagnostics from this server will no longer be available.",
    category: (overrides[server.id] ?? server.enabled) === false ? "OFF" : "ON",
  }));
  const selected = await selectPalette(ctx, items, "Language servers");
  if (!selected) return;
  if (typeof ctx.reload !== "function") {
    ctx.ui.notify("reload is unavailable from this Pi UI context", "error");
    return;
  }
  if (!await confirmAndSettle(ctx, "Change language server", `Changing ${selected.label} reloads Pi and will stop the current operation.`)) return;
  const enabled = await toggleLspServer(configPath, selected.id);
  ctx.ui.notify(
    `${selected.id}: ${enabled ? "enabled" : "disabled"}; reloading Pi extensions`,
    "info",
  );
  await ctx.reload();
}
