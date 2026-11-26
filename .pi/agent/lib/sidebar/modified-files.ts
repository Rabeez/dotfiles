import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { SESSION_ENTRIES } from "../contracts/session-entries.ts";

export interface ModifiedFile {
  path: string;
  added: number | null;
  removed: number | null;
}

export function parseGitStatus(output: string): string[] {
  const records = output.split("\0");
  const paths: string[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.length < 4) continue;
    const status = record.slice(0, 2);
    const path = record.slice(3);
    if (path) paths.push(path);
    if (status.includes("R") || status.includes("C")) index += 1;
  }
  return paths;
}

export function parseGitNumstat(output: string): Map<string, { added: number; removed: number }> {
  const records = output.split("\0");
  const stats = new Map<string, { added: number; removed: number }>();
  for (let index = 0; index < records.length; index += 1) {
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(records[index]);
    if (!match) continue;
    const path = match[3] || records[index += 2];
    if (!path || match[1] === "-" || match[2] === "-") continue;
    stats.set(path, { added: Number(match[1]), removed: Number(match[2]) });
  }
  return stats;
}

function absoluteTouchedPath(cwd: string, path: string): string {
  return isAbsolute(path) ? path : resolve(cwd, path);
}

export function pathsFromToolCall(toolName: string, input: unknown, cwd: string): string[] {
  if (!input || typeof input !== "object") return [];
  const args = input as Record<string, unknown>;
  if (toolName === "write" || toolName === "edit") {
    const path = args.path ?? args.filePath ?? args.file_path;
    return typeof path === "string" && path.length > 0 ? [absoluteTouchedPath(cwd, path)] : [];
  }
  if (toolName !== "apply_patch" || typeof args.patchText !== "string") return [];
  return [...args.patchText.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)]
    .map((match) => absoluteTouchedPath(cwd, match[1].trim()));
}

export function touchedPathsFromBranch(branch: unknown, cwd: string): Set<string> {
  const paths = new Set<string>();
  if (!Array.isArray(branch)) return paths;
  for (const entry of branch) {
    if (entry?.type === "custom" && entry.customType === SESSION_ENTRIES.sidebarFiles && Array.isArray(entry.data?.paths)) {
      for (const path of entry.data.paths) if (typeof path === "string") paths.add(path);
      continue;
    }
    const message = entry?.type === "message" ? entry.message : null;
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part?.type !== "toolCall") continue;
      for (const path of pathsFromToolCall(String(part.name ?? ""), part.arguments, cwd)) paths.add(path);
    }
  }
  return paths;
}

export function changedModifiedPaths(before: ModifiedFile[], after: ModifiedFile[]): string[] {
  const previous = new Map(before.map((file) => [file.path, `${file.added}:${file.removed}`]));
  return after
    .filter((file) => previous.get(file.path) !== `${file.added}:${file.removed}`)
    .map((file) => file.path);
}

export function refreshModifiedFiles(
  cwd: string,
  includedPaths: ReadonlySet<string> | null,
  callback: (files: ModifiedFile[]) => void,
): void {
  execFile("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 2000 }, (rootError, rootOutput) => {
    if (rootError) {
      callback([]);
      return;
    }
    const root = rootOutput.trim();
    execFile("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: root, timeout: 2000 }, (statusError, statusOutput) => {
      if (statusError) {
        callback([]);
        return;
      }
      const paths = parseGitStatus(statusOutput)
        .filter((path) => includedPaths === null || includedPaths.has(path) || includedPaths.has(join(root, path)))
        .sort();
      if (paths.length === 0) {
        callback([]);
        return;
      }
      execFile("git", ["diff", "--numstat", "-z", "HEAD", "--"], { cwd: root, timeout: 2000 }, (diffError, diffOutput) => {
        const stats = diffError ? new Map<string, { added: number; removed: number }>() : parseGitNumstat(diffOutput);
        callback(paths.map((path) => {
          const stat = stats.get(path);
          if (stat) return { path, ...stat };
          const absolute = join(root, path);
          if (!existsSync(absolute)) return { path, added: 0, removed: 0 };
          try {
            const contents = readFileSync(absolute, "utf8");
            const lines = contents === "" ? 0 : contents.split("\n").length - (contents.endsWith("\n") ? 1 : 0);
            return { path, added: lines, removed: 0 };
          } catch {
            return { path, added: null, removed: null };
          }
        }));
      });
    });
  });
}

export function collectModifiedFiles(cwd: string, includedPaths: ReadonlySet<string> | null): Promise<ModifiedFile[]> {
  return new Promise((resolveFiles) => refreshModifiedFiles(cwd, includedPaths, resolveFiles));
}
