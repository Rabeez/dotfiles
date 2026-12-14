import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

const entryType = "dotfiles-work-instructions";
const filename = "INSTRUCTIONS_FOR_WORK.md";
type Notice = { status: "loaded" } | { status: "failed"; code: string };

export function installWorkInstructions(pi: ExtensionAPI, home = homedir()) {
  let rules: string | undefined;
  pi.registerEntryRenderer<Notice>(entryType, (entry, _options, theme) => {
    if (!entry.data) return undefined;
    return entry.data.status === "loaded"
      ? new Text(theme.fg("warning", "Work instructions loaded"), 1, 0)
      : new Text(theme.fg("error", `Could not read ${filename}: ${entry.data.code}`), 1, 0);
  });

  pi.on("session_start", async (_event, ctx) => {
    rules = undefined;
    const root = ["dotfiles", "dotfiles_WORK"].map((name) => join(home, name)).find((dir) => {
      const fromRoot = relative(dir, ctx.cwd);
      return !isAbsolute(fromRoot) && fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`);
    });
    if (!root) return;
    const path = join(root, filename);
    let notice: Notice;
    try {
      rules = await readFile(path, "utf8");
      notice = { status: "loaded" };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        // A dangling symlink is a broken configuration, not an absent file.
        try {
          await lstat(path);
        } catch (statError) {
          if ((statError as NodeJS.ErrnoException).code === "ENOENT") return;
        }
      }
      notice = { status: "failed", code: code ?? "read failed" };
    }
    if (!ctx.hasUI) return;
    const previous = ctx.sessionManager.getBranch().slice().reverse().find(
      (entry) => entry.type === "custom" && entry.customType === entryType,
    );
    if (previous?.type !== "custom" || JSON.stringify(previous.data) !== JSON.stringify(notice)) {
      // UI-only: never write the work rules into the transcript notice.
      pi.appendEntry(entryType, notice);
    }
  });

  pi.on("before_agent_start", (event) => {
    if (rules === undefined) return;
    (event.systemPromptOptions.sections ??= {}).work_instructions = rules;
  });
}

export default function (pi: ExtensionAPI) {
  installWorkInstructions(pi);
}
