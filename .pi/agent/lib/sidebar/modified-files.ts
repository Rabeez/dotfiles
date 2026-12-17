import { execFile } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export interface ModifiedFile {
  path: string;
  added: number | null;
  removed: number | null;
  previousPath?: string;
}

function statusPaths(output: string): Array<Pick<ModifiedFile, "path" | "previousPath">> {
  const records = output.split("\0");
  const paths: Array<Pick<ModifiedFile, "path" | "previousPath">> = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.length < 4) continue;
    const status = record.slice(0, 2);
    const path = record.slice(3);
    const source = /[RC]/.test(status) ? records[++index] : undefined;
    if (path) paths.push(status.includes("R") && source ? { path, previousPath: source } : { path });
  }
  return paths;
}

export function parseGitStatus(output: string): string[] {
  return statusPaths(output).map(({ path }) => path);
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

export function pathsFromToolResult(result: any, input: any, cwd: string): string[] {
  if (!result || result.isError !== false) return [];
  const { toolName, details } = result;
  const absolute = (path: unknown): string[] => {
    if (typeof path !== "string" || !path) return [];
    const resolved = resolve(cwd, path.replace(/^~(?=\/|$)/, homedir()));
    // Match Git's physical repo root, but don't dereference the file itself:
    // a changed or deleted symlink is reported by its own path.
    try { return [join(realpathSync(dirname(resolved)), basename(resolved))]; }
    catch { return [resolved]; }
  };
  if (toolName === "write" || toolName === "edit") {
    if (details?._type === "noChange") return [];
    return absolute(details?.filePath ?? input?.path ?? input?.file_path ?? input?.filePath);
  }
  if (toolName !== "apply_patch" || details?._type !== "applyPatchInfo" ||
      details.result?.ok !== true || !Array.isArray(details.result.applied)) return [];
  return details.result.applied.flatMap((change: any) => {
    switch (change?.action) {
      case "move": return [...absolute(change.path), ...absolute(change.movePath)];
      case "update":
        return typeof change.oldContent === "string" && change.oldContent === change.newContent ? [] : absolute(change.path);
      case "add":
      case "delete": return absolute(change.path);
      default: return [];
    }
  });
}

export function touchedPathsFromBranch(branch: unknown, cwd: string): Set<string> {
  const paths = new Set<string>();
  const inputs = new Map<string, unknown>();
  if (!Array.isArray(branch)) return paths;
  for (const entry of branch) {
    // Old sidebar snapshots mixed session edits with concurrent worktree changes.
    // Reconstruct from successful tool results instead of trusting those entries.
    const message = entry?.type === "message" ? entry.message : null;
    if (message?.role === "assistant" && Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part?.type === "toolCall") inputs.set(part.id, part.arguments);
      }
    } else if (message?.role === "toolResult") {
      for (const path of pathsFromToolResult(message, inputs.get(message.toolCallId), cwd)) paths.add(path);
      inputs.delete(message.toolCallId);
    }
  }
  return paths;
}

export function refreshModifiedFiles(
  cwd: string,
  includedPaths: ReadonlySet<string> | null,
  callback: (files: ModifiedFile[] | null) => void,
): void {
  if (includedPaths?.size === 0) return callback([]);
  execFile("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 2000 }, (rootError, rootOutput) => {
    if (rootError) {
      callback(null);
      return;
    }
    const root = rootOutput.trim();
    execFile("git", ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: root, timeout: 3000, maxBuffer: 8 * 1024 * 1024 }, (statusError, statusOutput) => {
      if (statusError) {
        callback(null);
        return;
      }
      const paths = statusPaths(statusOutput)
        .filter(({ path }) => includedPaths === null || includedPaths.has(path) || includedPaths.has(join(root, path)))
        .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      if (paths.length === 0) {
        callback([]);
        return;
      }
      execFile("git", ["diff", "--numstat", "-z", "HEAD", "--"], { cwd: root, timeout: 2000 }, (diffError, diffOutput) => {
        const stats = diffError ? new Map<string, { added: number; removed: number }>() : parseGitNumstat(diffOutput);
        callback(paths.map((file) => {
          const stat = stats.get(file.path);
          if (stat) return { ...file, ...stat };
          const absolute = join(root, file.path);
          if (!existsSync(absolute)) return { ...file, added: 0, removed: 0 };
          try {
            const contents = readFileSync(absolute, "utf8");
            const lines = contents === "" ? 0 : contents.split("\n").length - (contents.endsWith("\n") ? 1 : 0);
            return { ...file, added: lines, removed: 0 };
          } catch {
            return { ...file, added: null, removed: null };
          }
        }));
      });
    });
  });
}

export function collectModifiedFiles(cwd: string, includedPaths: ReadonlySet<string> | null): Promise<ModifiedFile[]> {
  return new Promise((resolveFiles) => refreshModifiedFiles(cwd, includedPaths, (files) => resolveFiles(files ?? [])));
}
