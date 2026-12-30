import { getMarkdownTheme, highlightCode, type Theme } from "@earendil-works/pi-coding-agent";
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

const PARAMETER = /\$\{[^{}"'`\\$]*\}|\$(?:[A-Za-z_]\w*|[0-9@*#?$!_-])/;
const SHELL_PART = new RegExp([
  /\$'(?:\\[\s\S]|[^'\\])*(?:'|$)/, /'[^']*(?:'|$)/,
  /"(?:\\[\s\S]|[^"\\])*(?:"|$)/, /\\[\s\S]?/, PARAMETER,
  /[^ \t\n;|&<>()'"\\$`]+/, /\$(?![({])/,
].map(pattern => pattern.source).join("|"), "y");
const REDIRECT = /(?:\d+)?(?:<<<|<<-?|>>|<>|>&|<&|>\||[<>])|&>>?/y;
const SEPARATOR = /&&|\|\||\|&|[\n;|&()]/y;
const CONTROL = /^(?:if|then|elif|else|fi|while|until|do|done|!|time)$/;

type ShellTheme = Pick<Theme, "fg">;

/** Display-only lexer for common commands; leave compound Bash grammar to Pi. */
export function shellCommandLines(text: string, theme: ShellTheme): string[] {
  const source = cleanToolText(text);
  const fallback = () => toolCode(source, "bash", theme);
  let display = "";
  let head = true;
  let redirect = false;
  let options = true;
  const paint = (role: Parameters<ShellTheme["fg"]>[0], value: string) =>
    value.split("\n").map(line => line ? theme.fg(role, line) : "").join("\n");
  const interpolation = new RegExp(`\\\\[\\s\\S]|${PARAMETER.source}`, "g");
  for (let i = 0; i < source.length;) {
    const ch = source[i];
    if (ch === " " || source.startsWith("\\\n", i)) {
      const end = i + (ch === " " ? 1 : 2);
      display += source.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "#") {
      const end = source.indexOf("\n", i);
      display += paint("syntaxComment", source.slice(i, end < 0 ? undefined : end));
      i = end < 0 ? source.length : end;
      continue;
    }
    // Don't mistake heredoc bodies, arithmetic, or process substitutions for command words.
    if (/^(?:\(\(|[<>]\()/.test(source.slice(i, i + 2))) return fallback();
    REDIRECT.lastIndex = SEPARATOR.lastIndex = i;
    const redirection = REDIRECT.exec(source)?.[0];
    const separator = redirection ? undefined : SEPARATOR.exec(source)?.[0];
    if (redirection || separator) {
      const operator = (redirection ?? separator)!;
      if (redirection && /^(?:\d+)?<<-?$/.test(operator)) return fallback();
      display += operator === "\n" ? operator : paint("syntaxOperator", operator);
      i += operator.length;
      redirect = Boolean(redirection);
      if (separator) head = options = true;
      continue;
    }
    const start = i;
    const parts: string[] = [];
    while (i < source.length) {
      SHELL_PART.lastIndex = i;
      const part = SHELL_PART.exec(source)?.[0];
      if (!part) break;
      parts.push(part);
      i += part.length;
    }
    if (i === start || source[i] === "$" || source[i] === "`") return fallback();
    const word = source.slice(start, i);
    if (head && !redirect && /^(?:for|select|case|function|\[\[)$/.test(word)) return fallback();
    const keyword = head && !redirect && CONTROL.test(word);
    const assignment = head && !redirect ? /^[A-Za-z_]\w*(?=\+?=)/.exec(word)?.[0] : undefined;
    const option = !head && options && !redirect ? /^(?:--?[\w?][\w?.-]*|--$)/.exec(word)?.[0] : undefined;
    const role = keyword ? "syntaxKeyword" : head && !redirect && !assignment ? "syntaxFunction" : "text";
    for (const [index, part] of parts.entries()) {
      if (index === 0 && assignment) {
        const operator = part.startsWith("+=", assignment.length) ? "+=" : "=";
        display += paint("syntaxVariable", assignment) + paint("syntaxOperator", operator)
          + paint("text", part.slice(assignment.length + operator.length));
      } else if (index === 0 && option) {
        display += paint("syntaxType", option) + paint("text", part.slice(option.length));
      } else if (part.startsWith('"')) {
        if ([...part.matchAll(/\\[\s\S]|\$\(|`/g)].some(match => !match[0].startsWith("\\"))) return fallback();
        let position = 0;
        for (const match of part.matchAll(interpolation)) {
          if (match[0].startsWith("\\")) continue;
          display += paint("syntaxString", part.slice(position, match.index));
          display += paint("syntaxVariable", match[0]);
          position = match.index + match[0].length;
        }
        display += paint("syntaxString", part.slice(position));
      } else {
        display += paint(part.startsWith("'") || part.startsWith("$'") ? "syntaxString" :
          part.startsWith("$") && part.length > 1 ? "syntaxVariable" : role, part);
      }
    }
    if (word === "--") options = false;
    if (!redirect && !keyword && !assignment) head = false;
    redirect = false;
  }
  return display.split("\n");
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
    ["command", name === "powershell" ? "powershell" : "bash"],
    ["code", typeof args.language === "string" ? args.language : name === "codemode" ? "javascript" : ""],
    ["query", /(?:^|_|\b)sql(?:_|\b)/i.test(name) ? "sql" : ""],
  ] as const) {
    if (!language || typeof args[field] !== "string" || !args[field].trim()) continue;
    result.addChild(heading(field === "command" ? "Command" : field === "query" ? "Query" : "Code"));
    const lines = field === "command" && name !== "powershell"
      ? shellCommandLines(args[field], theme) : toolCode(args[field], language, theme);
    result.addChild(new Text(lines.join("\n"), 0, 0));
    delete args[field];
  }
  if (Object.keys(args).length) {
    result.addChild(heading("Arguments"));
    result.addChild(new Text(toolCode(JSON.stringify(args, null, 2), "json", theme).join("\n"), 0, 0));
  }
  return result;
}
