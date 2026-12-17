import { generateUnifiedPatch } from "@earendil-works/pi-coding-agent";
import { MouseRegion, Text, replaceControlCharacters, stripTerminalSequences } from "@earendil-works/pi-tui";
import { UI_COLORS } from "./colors.ts";

// Render from the actual patch, not the downstream pi-diff preview (which
// limits wrapped rows per line and cannot recover text after clipping it).
export function wrappedToolDiff(tool: string, details: any, theme: any): Text | undefined {
  let patches: string[] = [];
  if (tool === "edit" && typeof details?.patch === "string" && details.patch) {
    patches = [details.patch];
  } else if (tool === "edit" && typeof details?.diff === "string" && details.diff) {
    patches = [details.diff];
  } else if (tool === "write" && typeof details?.oldContent === "string" && typeof details.newContent === "string") {
    patches = [generateUnifiedPatch(details.filePath ?? "file", details.oldContent, details.newContent)];
  } else if (tool === "apply_patch" && details?._type === "applyPatchInfo" && Array.isArray(details.result?.applied)) {
    const changes = details.result.applied;
    for (const change of changes) {
      const { action, path, movePath, oldContent, newContent } = change ?? {};
      if (typeof path !== "string") return undefined;
      if (action === "move" && typeof movePath === "string") {
        patches.push(`${path} → ${movePath}`);
        continue;
      }
      if (!["add", "update", "delete"].includes(action)
        || (action !== "add" && typeof oldContent !== "string")
        || (action !== "delete" && typeof newContent !== "string")) return undefined;
      patches.push(generateUnifiedPatch(path, oldContent ?? "", newContent ?? ""));
    }
  }
  if (!patches.length) return undefined;
  const body = patches.map((patch) => patch.replace(/\r?\n$/, "").split("\n").map((raw) => {
    const line = replaceControlCharacters(raw.replace(/\t/g, "    "));
    const color = /^(?:--- |\+\+\+ |@@)/.test(line) ? UI_COLORS.heading
      : line.startsWith("+") ? UI_COLORS.addition : line.startsWith("-") ? UI_COLORS.removal : UI_COLORS.output;
    return theme.fg(color, line);
  }).join("\n")).join("\n\n");
  return new Text(body, 0, 0);
}

export function diffCountText(text: string, theme: any): string {
  return text.replace(/[+−-]\d+/g, (count) => theme.fg(count.startsWith("+") ? UI_COLORS.addition : UI_COLORS.removal, count));
}

/** Normalize only a downstream edit heading, never its diff/code body or payload. */
export function diffHeadingColors(inner: any, details: any, theme: any): any {
  if (!inner || !Number.isFinite(details?.linesAdded) || !Number.isFinite(details?.linesRemoved)) return inner;
  const paintLast = (line: string, token: string, color: string) => {
    const index = line.lastIndexOf(token);
    if (index < 0 || /\d/.test(line[index + token.length] ?? "")) return line;
    return line.slice(0, index) + theme.fg(color, token) + line.slice(index + token.length);
  };
  const mouse = new MouseRegion(inner, () => undefined);
  return {
    render(width: number): string[] {
      const lines = inner.render(width);
      if (!/^\s*[←→]?\s*(?:edit|write|apply_patch|patch)\b/i.test(stripTerminalSequences(lines[0] ?? ""))) return lines;
      return lines.map((line: string, index: number) => {
        if (index > 0) return line;
        let colored = details.linesAdded > 0 ? paintLast(line, `+${details.linesAdded}`, UI_COLORS.addition) : line;
        if (details.linesRemoved > 0) {
          colored = paintLast(colored, `-${details.linesRemoved}`, UI_COLORS.removal);
          colored = paintLast(colored, `−${details.linesRemoved}`, UI_COLORS.removal);
        }
        return colored;
      });
    },
    handleMouse(event: any) { return mouse.handleMouse(event); },
    handleInput(data: string) { return inner.handleInput?.(data); },
    invalidate() { inner.invalidate?.(); },
  };
}
