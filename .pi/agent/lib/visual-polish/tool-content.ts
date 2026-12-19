import { getMarkdownTheme, highlightCode } from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Text, replaceControlCharacters, stripTerminalSequences } from "@earendil-works/pi-tui";
import { UI_COLORS } from "./colors.ts";

export function cleanToolText(text: string): string {
  return stripTerminalSequences(text).replace(/\r\n?/g, "\n").split("\n")
    .map(line => replaceControlCharacters(line.replace(/\t/g, "    "))).join("\n");
}

export function toolCode(text: string, language: string, theme: any): string[] {
  const safe = cleanToolText(text);
  try { return highlightCode(safe, language); }
  catch { return safe.split("\n").map(line => theme.fg(UI_COLORS.output, line)); }
}

// Strong signals only: ordinary command output, file lists and diagnostic
// indentation should remain literal rather than turning into Markdown lists.
const MARKDOWN = /^(?: {0,3}(?:#{1,6}\s+|`{3,}|~{3,}|\|.+\|\s*$)|\s*>\s+)|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^\s)]+\)/m;
const RAW_OUTPUT = /^(?:bash|grep|find|ls|lsp_\S+|edit|write|apply_patch)$/;

type ContentKind = { language: string } | "markdown" | "text";

export function classifyToolOutput(name: string, text: string, details: any): ContentKind {
  const contentType = String(details?.contentType ?? details?.mimeType ?? "").split(";", 1)[0].toLowerCase();
  if (contentType === "text/markdown") return "markdown";
  if (contentType === "application/json" || contentType.endsWith("+json")) return { language: "json" };
  if (contentType === "text/x-shellscript") return { language: "bash" };
  if (/^\s*[\[{]/u.test(text)) {
    try { JSON.parse(text); return { language: "json" }; } catch { /* a log line or incomplete JSON */ }
  }
  if (!RAW_OUTPUT.test(name) && MARKDOWN.test(text)) return "markdown";
  return "text";
}

export function toolOutput(name: string, text: string, theme: any, details?: any): Text | Markdown {
  const safe = cleanToolText(text);
  const kind = classifyToolOutput(name, safe, details);
  if (kind === "markdown") return new Markdown(safe, 0, 0, getMarkdownTheme());
  if (kind !== "text") return new Text(toolCode(safe, kind.language, theme).join("\n"), 0, 0);
  return new Text(theme.fg(UI_COLORS.output, safe), 0, 0);
}

/** Enrich flat native output only when it is a direct copy of the payload.
 * A native renderer may have added richer sections, layout, or controls. */
export function enrichToolOutput(component: any, name: string, text: string, theme: any, details?: any): any {
  const safe = cleanToolText(text).trim();
  if (!safe || classifyToolOutput(name, safe, details) === "text") return component;
  const visit = (child: any): any => {
    if (child && Object.getPrototypeOf(child) === Text.prototype && typeof child.text === "string" && cleanToolText(child.text).trim() === safe) {
      return toolOutput(name, text, theme, details);
    }
    if (child && Object.getPrototypeOf(child) === Container.prototype) {
      const contents = child.children.map(visit);
      if (contents.some((entry: any, index: number) => entry !== child.children[index])) {
        const replacement = new Container();
        for (const entry of contents) replacement.addChild(entry);
        return replacement;
      }
    }
    return child;
  };
  return visit(component);
}

export function toolArguments(name: string, params: any, theme: any): Container {
  const result = new Container();
  const args = params && typeof params === "object" && !Array.isArray(params) ? { ...params } : {};
  const heading = (value: string) => new Text(theme.fg(UI_COLORS.heading, theme.bold(value)), 0, 0);
  for (const [field, language] of [
    ["command", "bash"],
    ["code", typeof args.language === "string" ? args.language : name === "codemode" ? "javascript" : ""],
    ["query", /(?:^|_|\b)sql(?:_|\b)/i.test(name) ? "sql" : ""],
  ] as const) {
    if (!language || typeof args[field] !== "string" || !args[field].trim()) continue;
    result.addChild(heading(field === "command" ? "Command" : field === "query" ? "Query" : "Code"));
    result.addChild(new Text(toolCode(args[field], language, theme).join("\n"), 0, 0));
    delete args[field];
  }
  if (Object.keys(args).length) {
    result.addChild(heading("Arguments"));
    result.addChild(new Text(toolCode(JSON.stringify(args, null, 2), "json", theme).join("\n"), 0, 0));
  }
  return result;
}
