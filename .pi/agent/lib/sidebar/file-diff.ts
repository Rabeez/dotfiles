import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { ModifiedFile } from "./modified-files.ts";

export const SPLIT_DIFF_WIDTH = 100;

function run(command: string, args: string[], cwd: string, signal: AbortSignal, input = "", expectedExit?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { cwd, signal, timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error && (expectedExit === undefined || error.code !== expectedExit)) reject(error);
      else resolve(stdout);
    });
    // A missing executable or an early child exit can close stdin before the write.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

export async function loadFileDiff(cwd: string, file: ModifiedFile, signal: AbortSignal) {
  const paths = [file.path, ...(file.previousPath ? [file.previousPath] : [])];
  if (paths.some((path) => !path || isAbsolute(path) || path.split("/").includes(".."))) {
    throw new Error("Invalid repository-relative path");
  }
  const root = (await run("git", ["rev-parse", "--show-toplevel"], cwd, signal)).replace(/\n$/, "");
  const git = (args: string[], input = "", expectedExit?: number) =>
    run("git", ["--no-pager", "--literal-pathspecs", ...args], root, signal, input, expectedExit);
  const diff = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];
  const head = (await git(["rev-parse", "--verify", "-q", "HEAD"], "", 1)).trim();
  const base = head || (await git(["hash-object", "-t", "tree", "--stdin"])).trim();
  let patch = await git([...diff, "--find-renames", base, "--", ...paths]);
  if (!patch && await git(["ls-files", "--others", "--exclude-standard", "-z", "--", file.path])) {
    const stat = await lstat(join(root, file.path));
    if (stat.isFile() || stat.isSymbolicLink()) {
      patch = await git([...diff, "--no-index", "--", "/dev/null", `./${file.path}`], "", 1);
    }
  }
  // Keep untrusted file contents from supplying active terminal escapes to Delta.
  patch = patch.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (character) =>
    character === "\r" ? "␍" : `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}`);
  return { root, patch };
}

export async function formatFileDiff(root: string, patch: string, width: number, signal: AbortSignal, split = width >= SPLIT_DIFF_WIDTH): Promise<string[]> {
  const output = await run("delta", [
    "--paging=never", "--hyperlinks=false", "--line-fill-method=spaces", "--wrap-max-lines=unlimited", "--max-line-length=0",
    `--side-by-side=${split}`, `--width=${width}`,
  ], root, signal, patch);
  // Preserve only color/style escapes, not hyperlinks or cursor/screen commands.
  const safe = output.replace(/(\x1b\[[0-9;:]*m)|\x1b\[[0-2]?K|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (_, style: string | undefined) => style ?? "");
  return safe.replace(/\n$/, "").split("\n");
}
