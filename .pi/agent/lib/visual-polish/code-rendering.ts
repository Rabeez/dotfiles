import { UI_COLORS } from "./colors.ts";
import { homedir } from "node:os";
import { Container, Text, replaceControlCharacters, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
  getLanguageFromPath,
  highlightCode,
} from "@earendil-works/pi-coding-agent";

const LANGUAGE_ICONS: Record<string, string> = {
  bash: "", shell: "", sh: "", zsh: "", fish: "",
  c: "", cpp: "", cxx: "", csharp: "󰌛", cs: "󰌛",
  css: "", scss: "", sass: "", less: "",
  dart: "", dockerfile: "󰡨", docker: "󰡨",
  elixir: "", erlang: "", go: "", graphql: "",
  html: "", java: "", javascript: "", js: "", jsx: "",
  json: "", json5: "", jsonc: "", julia: "",
  kotlin: "", latex: "", tex: "", lua: "",
  markdown: "", md: "", nix: "", objectivec: "",
  perl: "", php: "", powershell: "󰨊", python: "", py: "",
  r: "󰟔", ruby: "", rust: "", scala: "", sql: "",
  svelte: "", swift: "", terraform: "", toml: "",
  ts: "", tsx: "", typescript: "", typst: "",
  vim: "", vue: "", wasm: "", xml: "󰗀",
  yaml: "", yml: "",
  text: "󰈙", plaintext: "󰈙", txt: "󰈙",
};

export function languageIcon(language: string): string {
  const normalized = language.trim().toLowerCase().split(/[\s,{]/, 1)[0];
  return LANGUAGE_ICONS[normalized] ?? "";
}

export function decorateCodeFenceLanguage(rendered: string[], language: string): string[] {
  const label = language.trim();
  if (!label || rendered.length === 0) return rendered;
  const index = rendered[0].indexOf(label);
  if (index < 0) return rendered;
  const lines = [...rendered];
  lines[0] = `${lines[0].slice(0, index)}${languageIcon(label)} ${lines[0].slice(index)}`;
  return lines;
}

export function compactPath(path: string): string {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

export function numberCodeLines(
  lines: string[],
  startLine = 1,
  styleGutter: (text: string) => string = (text) => text,
): string[] {
  const lastLine = startLine + Math.max(0, lines.length - 1);
  const width = String(lastLine).length;
  return lines.map((line, index) => `${styleGutter(`${String(startLine + index).padStart(width)} │`)} ${line}`);
}

export function numberRenderedMarkdownCode(
  rendered: string[],
  source: string,
  indent = "  ",
  styleGutter: (text: string) => string = (text) => text,
): string[] {
  const count = source.split("\n").length;
  if (rendered.length < count + 2) return rendered;
  const body = rendered.slice(1, count + 1).map((line) => line.startsWith(indent) ? line.slice(indent.length) : line);
  const numbered = numberCodeLines(body, 1, styleGutter).map((line) => `${indent}${line}`);
  return [rendered[0], ...numbered, ...rendered.slice(count + 1)];
}

export function wrapFileLine(line: string, width: number): string[] {
  return wrapTextWithAnsi(line.replace(/\t/g, "    "), Math.max(1, width));
}

function highlightedNumberedCode(content: string, path: string, startLine: number, theme: any) {
  const language = getLanguageFromPath(path);
  const safe = content.split("\n").map((line) => replaceControlCharacters(line.replace(/\t/g, "    "))).join("\n");
  const lines = language ? highlightCode(safe, language) : safe.split("\n").map((line) => theme.fg(UI_COLORS.output, line));
  const digits = String(startLine + lines.length - 1).length;
  const style = (text: string) => theme.fg(UI_COLORS.subtle, text);
  let cached: { width: number; lines: string[] } | undefined;
  return {
    render(width: number) {
      if (cached?.width === width) return cached.lines;
      const showGutter = width >= digits + 5;
      const continuation = showGutter ? style(`${" ".repeat(digits)} │ `) : "";
      const bodyWidth = width - visibleWidth(continuation);
      const rows = lines.flatMap((line, i) => wrapFileLine(line, bodyWidth).map((row, j) =>
        (j === 0 && showGutter ? style(`${String(startLine + i).padStart(digits)} │ `) : continuation) + row));
      cached = { width, lines: rows };
      return rows;
    },
    invalidate() { cached = undefined; },
  };
}

function rawResultText(result: any): string {
  if (!Array.isArray(result?.content)) return "";
  return result.content.flatMap((part: any) => part?.type === "text" ? [String(part.text ?? "")] : []).join("\n").replace(/\r/g, "");
}

function splitReadNotice(output: string): { code: string; notice: string } {
  const lines = output.split("\n");
  const noticeIndex = lines.findIndex((line) => /^\[(?:Showing lines|\d+ more lines|Line \d+)/.test(line));
  if (noticeIndex < 0) return { code: output, notice: "" };
  const codeLines = lines.slice(0, noticeIndex);
  while (codeLines.at(-1) === "") codeLines.pop();
  return { code: codeLines.join("\n"), notice: lines.slice(noticeIndex).join("\n") };
}

export function numberedReadResult(result: any, theme: any, context: any, compact: boolean): any | undefined {
  if (context.isError || result?.content?.some((part: any) => part?.type === "image")) return undefined;
  const output = rawResultText(result);
  if (!output) return undefined;
  const path = String(context.args?.path ?? context.args?.file_path ?? "");
  const startLine = Math.max(1, Number(context.args?.offset ?? 1) || 1);
  const { code, notice } = splitReadNotice(output);
  const header = compact
    ? `  ${theme.fg(UI_COLORS.success, "✓")} ${theme.fg(UI_COLORS.heading, theme.bold("Read"))}${path ? theme.fg(UI_COLORS.muted, `  ${compactPath(path)}`) : ""}`
    : "";
  const view = new Container();
  if (header) view.addChild(new Text(header, 0, 0));
  if (code) view.addChild(highlightedNumberedCode(code, path, startLine, theme));
  if (notice) view.addChild(new Text(theme.fg(UI_COLORS.warning, notice), 0, 0));
  return view;
}

export function numberedNewFileResult(toolName: string, result: any, theme: any): any | undefined {
  const details = result?.details;
  let content: string | undefined;
  let path = "";
  if (toolName === "write" && details?._type === "new") {
    content = details.content;
    path = String(details.filePath ?? "");
  } else if (toolName === "apply_patch" && details?._type === "applyPatchInfo") {
    const applied = details.result?.applied;
    if (Array.isArray(applied) && applied.length === 1 && applied[0]?.action === "add") {
      content = applied[0].newContent;
      path = String(applied[0].path ?? "");
    }
  }
  if (typeof content !== "string") return undefined;
  const lineCount = content.split("\n").length;
  const header = theme.fg(UI_COLORS.success, `✓ new file (${lineCount} lines)`);
  const view = new Container();
  view.addChild(new Text(header, 0, 0));
  if (content) view.addChild(highlightedNumberedCode(content, path, 1, theme));
  return view;
}
