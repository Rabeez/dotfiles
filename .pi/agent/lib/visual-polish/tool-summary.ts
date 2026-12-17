import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { compactPath } from "./code-rendering.ts";

export function rawResultText(result: any): string {
  return Array.isArray(result?.content)
    ? result.content.filter((part: any) => part?.type === "text").map((part: any) => String(part.text ?? "")).join("\n").replace(/\r/g, "")
    : "";
}

export function resultText(result: any): string { return stripTerminalSequences(rawResultText(result)).trim(); }

function stringValue(value: unknown): string | undefined {
  if (typeof value === "string") return stripTerminalSequences(value).trim() || undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

export function toolDisplayName(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return `${mcp[1]} / ${mcp[2].replaceAll("_", " ")}`;
  if (name.startsWith("lsp_")) return `LSP ${name.slice(4).replaceAll("_", " ")}`;
  if (name.startsWith("session_")) return `Session ${name.slice(8).replaceAll("_", " ")}`;
  if (name === "tool_search") return "Tool search";
  if (name === "todo") return "Todo list updated";
  return name.charAt(0).toUpperCase() + name.slice(1).replaceAll("_", " ");
}

export function isSubagentTool(name: string): boolean {
  return /^(?:subagent(?:_|$)|subagents(?:_|$)|bg_wait$|contact_supervisor$)/.test(name);
}

export function toolIcon(name: string): string {
  if (name === "skill" || name.startsWith("mcp__")) return "";
  if (name === "read") return "";
  if (name === "bash") return "";
  if (["edit", "write", "apply_patch"].includes(name)) return "";
  if (name === "todo") return "";
  if (isSubagentTool(name)) return "";
  if (/search|grep|find|references/.test(name)) return "";
  if (/fetch|web/.test(name)) return "";
  return "";
}

export function formatToolArguments(name: string, input: unknown): string {
  const args = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const path = stringValue(args.path) ?? stringValue(args.filePath) ?? stringValue(args.file);
  if (name === "todo") return "";
  if (name === "bash") return (stringValue(args.command) ?? "").split("\n")[0];
  if (isSubagentTool(name)) {
    const options = args.options && typeof args.options === "object" ? args.options as Record<string, unknown> : {};
    const workflow = args.workflow === true || args.workflow === "true" ? "workflow" : stringValue(args.workflow);
    return [args.action, args.agent, workflow, args.id ?? args.runId ?? options.runId, args.key, options.view, args.reason]
      .map(stringValue).filter(Boolean).join(" · ");
  }
  if (name === "read") {
    const range = args.offset || args.limit
      ? `:${String(args.offset ?? 1)}–${args.limit ? Number(args.offset ?? 1) + Number(args.limit) - 1 : "end"}` : "";
    return path ? `${compactPath(path)}${range}` : "";
  }
  if (name === "grep") return [`“${stringValue(args.pattern) ?? stringValue(args.query) ?? ""}”`, path && compactPath(path)].filter(Boolean).join(" · ");
  if (name === "find") return [stringValue(args.pattern) ?? stringValue(args.glob), path && compactPath(path)].filter(Boolean).join(" · ");
  if (name === "ls") return path ? compactPath(path) : ".";
  if (name === "apply_patch" && Array.isArray(args.changes)) {
    const paths = [...new Set(args.changes.map((c: any) => c.path).filter((p: unknown) => typeof p === "string"))];
    return paths.length === 1 ? compactPath(String(paths[0])) : `${paths.length} files`;
  }
  for (const key of ["queries", "urls"]) {
    if (Array.isArray(args[key]) && args[key].length > 0) {
      const values = args[key] as unknown[];
      return `${stringValue(values[0]) ?? ""}${values.length > 1 ? ` (+${values.length - 1})` : ""}`;
    }
  }
  const values = ["query", "symbol", "name", "table", "column", "issueIdOrKey", "url"].flatMap((key) => {
    const value = stringValue(args[key]); return value ? [value] : [];
  });
  if (path) values.push(compactPath(path));
  if (values.length) return values.slice(0, 2).join(" · ");
  // Unknown payload fields can be code, secrets or entire documents. Keep them
  // out of the one-line view; the retained payload remains in expanded output.
  return "";
}

function formatDiffStats(added: number, removed: number): string {
  return [added > 0 ? `+${added}` : "", removed > 0 ? `−${removed}` : ""].filter(Boolean).join(" ");
}

function diffStats(result: any): string | undefined {
  const details = result?.details;
  if (Number.isFinite(details?.linesAdded) && Number.isFinite(details?.linesRemoved)) return formatDiffStats(details.linesAdded, details.linesRemoved);
  const diffs = typeof details?.diff === "string" ? [details.diff]
    : Array.isArray(details?.result?.applied) ? details.result.applied.map((item: any) => item.diff).filter((d: unknown) => typeof d === "string") : [];
  if (!diffs.length) return undefined;
  let added = 0, removed = 0;
  for (const line of diffs.join("\n").split("\n")) {
    // Pi's native edit renderer uses numbered +/- lines; unified diffs don't.
    if (/^\+(?!\+\+)/.test(line)) added++;
    if (/^-(?!--)/.test(line)) removed++;
  }
  return formatDiffStats(added, removed);
}

function testOutcome(output: string): string | undefined {
  const pass = output.match(/^# pass\s+(\d+)\s*$/m);
  const fail = output.match(/^# fail\s+(\d+)\s*$/m);
  if (pass && fail) return `${pass[1]} passed${Number(fail[1]) ? ` · ${fail[1]} failed` : ""}`;
  // Only accept recognizable summary lines, never numbers in arbitrary logs.
  const summaries = output.split("\n").filter((line) => /(?:\b\d+ passed\b|\b\d+ failed\b)/.test(line) && /^(?:\s*(?:=+|Tests?\b|Test Files\b|\d+ (?:passed|failed)))/.test(line));
  const last = summaries.at(-1);
  if (last) return [...last.matchAll(/\b\d+ (?:passed|failed|skipped|deselected)\b/g)].map((m) => m[0]).join(" · ") || undefined;
  const unittest = output.match(/^Ran (\d+) tests? in [\d.]+s\s*\n\s*OK\s*$/m);
  return unittest ? `${unittest[1]} passed` : undefined;
}

export function summarizeToolResult(name: string, result: any, isError: boolean, args: any = {}): string {
  const output = resultText(result);
  const lines = output.split("\n").filter((line) => line.trim());
  if (isError) {
    const diagnostic = lines.find((line) => /(?:error|denied|not found|failed|ENOENT|EACCES|FAIL\b)/i.test(line) && !/^\s*(?:at |Traceback)/.test(line));
    return diagnostic || lines[0] || "Failed";
  }
  if (name === "todo") return "";
  const details = result?.details ?? {};
  if (name === "web_search" && Number.isFinite(details.totalResults)) {
    const queries = details.successfulQueries ?? details.queryCount ?? 1;
    return `${details.totalResults} results · ${queries} quer${queries === 1 ? "y" : "ies"}${details.truncated ? " · partial" : ""}`;
  }
  if (name === "fetch_content" && Number.isFinite(details.successful)) {
    return `${details.title ? `${details.title} · ` : ""}${details.successful}/${details.urlCount ?? 1} pages fetched${details.truncated ? " · partial" : ""}`;
  }
  if (name === "get_search_content" && Number.isFinite(details.returnedChars)) return `${details.returnedChars.toLocaleString("en-US")} characters${details.nextOffset !== null && details.nextOffset !== undefined ? " · more available" : ""}`;
  if (name === "session_search" && Number.isFinite(details.resultCount)) return `${details.resultCount} sessions`;
  if (name === "tool_search" && Array.isArray(details.loaded)) return `${details.loaded.length} tools loaded`;
  if (name === "read") {
    if (result?.content?.some((p: any) => p.type === "image")) return "Image";
    const raw = stripTerminalSequences(rawResultText(result));
    const source = raw.split("\n");
    const notice = source.findIndex((line) => /^\[(?:Showing lines|\d+ more lines|Line \d+)/.test(line));
    const code = notice < 0 ? source : source.slice(0, notice);
    // The blank separating a truncation notice isn't a source-code line.
    if (code.at(-1) === "") code.pop();
    const count = raw ? code.length : 0;
    return `${count} line${count === 1 ? "" : "s"}${notice >= 0 ? " · partial" : ""}`;
  }
  if (name === "bash") {
    const tests = testOutcome(output);
    if (tests) return tests;
    const installed = output.match(/(?:added|changed|removed) \d+ packages?(?:,? (?:and )?(?:added|changed|removed) \d+ packages?)*(?: in [\d.]+[ms]+)?/);
    if (installed) return installed[0];
    const stats = output.match(/\d+ files? changed[^\n]*/);
    if (stats) return stats[0];
    return lines.length ? `${lines.length} output line${lines.length === 1 ? "" : "s"}` : "Completed · no output";
  }
  if (["write", "edit", "apply_patch"].includes(name)) {
    const diff = diffStats(result);
    if (diff) return diff;
    const content = result?.details?.content ?? (name === "write" ? args.content : undefined);
    if (typeof content === "string") return `${Number.isFinite(details.lines) ? details.lines : content ? content.split("\n").length : 0} lines written`;
    const applied = result?.details?.result?.applied;
    if (Array.isArray(applied)) return `${applied.length} file${applied.length === 1 ? "" : "s"} changed`;
    return lines[0] || "Updated";
  }
  if (name === "grep") {
    if (/no (?:matches|results)/i.test(output) || !output) return "No matches";
    const matches = lines.filter((line) => /^.+:\d+:/.test(line));
    return matches.length ? `${matches.length} match${matches.length === 1 ? "" : "es"}${/truncat|limit reached/i.test(output) || details.matchLimitReached || details.linesTruncated ? " · partial" : ""}` : `${lines.length} result lines`;
  }
  if (name === "find" || name === "ls") return !output || /^no (?:files|results)/i.test(output) ? "No entries" : `${lines.length} entr${lines.length === 1 ? "y" : "ies"}`;
  if (name === "subagent" && /Async:|Detached|Background task started/.test(output)) return "Started in background";
  if (name === "subagent" && /Executable agents/.test(output)) return `${lines.filter((line) => /^- [\w-]+ \(/.test(line)).length} roles`;
  if (name === "session_search") {
    const count = /^Found (\d+) sessions?/.exec(output);
    if (count) return `${count[1]} sessions`;
  }
  if (/^(?:lsp_|session_|tool_search)/.test(name)) return lines[0] || "No results";
  return lines[0] || (result?.content?.some((p: any) => p.type === "image") ? "Image" : "Completed");
}
