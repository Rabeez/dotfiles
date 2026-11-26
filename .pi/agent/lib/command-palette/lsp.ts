import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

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

export const LSP_CONFIG = join(homedir(), ".pi", "agent", "lsp.json");

export async function toggleLspServer(
  configPath: string,
  serverId: string,
): Promise<boolean> {
  const config = JSON.parse(await readFile(configPath, "utf8")) as LspConfig;
  const server = config.servers.find((candidate) => candidate.id === serverId);
  if (!server) throw new Error(`Unknown LSP server: ${serverId}`);
  server.enabled = server.enabled === false;
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  return server.enabled;
}

export async function manageLsp(
  ctx: any,
  selectPalette: PaletteSelector,
  configPath = LSP_CONFIG,
): Promise<void> {
  const config = JSON.parse(await readFile(configPath, "utf8")) as LspConfig;
  const items = config.servers.map((server) => ({
    id: server.id,
    label: server.id,
    description: server.enabled === false ? "Disabled · select to enable" : "Enabled · select to disable",
    category: server.enabled === false ? "OFF" : "ON",
  }));
  const selected = await selectPalette(ctx, items, "Language servers");
  if (!selected) return;
  const enabled = await toggleLspServer(configPath, selected.id);
  ctx.ui.notify(
    `${selected.id}: ${enabled ? "enabled" : "disabled"}; reloading Pi extensions`,
    "info",
  );
  if (typeof ctx.reload === "function") await ctx.reload();
  else ctx.ui.notify("reload is unavailable from this Pi UI context", "error");
}
