import { readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { isSubagentRole, type SubagentRoleId } from "../subagents/roles.ts";

export type ReasoningDisplayMode = "full" | "minimized";

export interface AppearanceConfig {
  reasoningDisplay: ReasoningDisplayMode;
  compactTools: boolean;
  activityIndicator: boolean;
  responsiveFooter: boolean;
  subagentRole: SubagentRoleId;
}

export const APPEARANCE_CONFIG_PATH = join(homedir(), ".pi", "agent", "appearance.json");
export const DEFAULT_APPEARANCE: AppearanceConfig = {
  reasoningDisplay: "full",
  compactTools: true,
  activityIndicator: true,
  responsiveFooter: true,
  subagentRole: "delegate",
};

function normalize(value: Record<string, unknown>): AppearanceConfig {
  return {
    reasoningDisplay: value.reasoningDisplay === "minimized" ? "minimized" : "full",
    compactTools: value.compactTools !== false,
    activityIndicator: value.activityIndicator !== false,
    responsiveFooter: value.responsiveFooter !== false,
    subagentRole: isSubagentRole(value.subagentRole) ? value.subagentRole : "delegate",
  };
}

async function readRaw(path: string): Promise<Record<string, unknown>> {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return {}; }
}

function readRawSync(path: string): Record<string, unknown> {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return {}; }
}

export async function readAppearance(path = APPEARANCE_CONFIG_PATH): Promise<AppearanceConfig> {
  try {
    return normalize(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function readAppearanceSync(path = APPEARANCE_CONFIG_PATH): AppearanceConfig {
  try {
    return normalize(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export async function updateAppearance(
  update: (current: AppearanceConfig) => AppearanceConfig | void,
  path = APPEARANCE_CONFIG_PATH,
): Promise<AppearanceConfig> {
  const raw = await readRaw(path);
  const current = normalize(raw);
  const next = update({ ...current }) ?? current;
  const normalized = normalize(next as unknown as Record<string, unknown>);
  await writeFile(path, `${JSON.stringify({ ...raw, ...normalized }, null, 2)}\n`, "utf8");
  return normalized;
}

export function updateAppearanceSync(
  update: (current: AppearanceConfig) => AppearanceConfig | void,
  path = APPEARANCE_CONFIG_PATH,
): AppearanceConfig {
  const raw = readRawSync(path);
  const current = normalize(raw);
  const next = update({ ...current }) ?? current;
  const normalized = normalize(next as unknown as Record<string, unknown>);
  writeFileSync(path, `${JSON.stringify({ ...raw, ...normalized }, null, 2)}\n`, "utf8");
  return normalized;
}

export async function readPreferredSubagentRole(path = APPEARANCE_CONFIG_PATH): Promise<SubagentRoleId> {
  return (await readAppearance(path)).subagentRole;
}

export async function savePreferredSubagentRole(role: SubagentRoleId, path = APPEARANCE_CONFIG_PATH): Promise<void> {
  const current = readRawSync(path);
  writeFileSync(path, `${JSON.stringify({ ...current, subagentRole: role }, null, 2)}\n`, "utf8");
}
