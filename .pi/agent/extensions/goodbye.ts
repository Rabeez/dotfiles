// Print a compact session card before Pi's native `pi --session <id>` hint.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const reset = "\x1b[0m";
const bold = "\x1b[1m";
const rgb = (red: number, green: number, blue: number) =>
  `\x1b[38;2;${red};${green};${blue}m`;
const bg = (red: number, green: number, blue: number) =>
  `\x1b[48;2;${red};${green};${blue}m`;

function themeMode(): "dark" | "light" {
  try {
    const mode = readFileSync(
      join(process.env.HOME || "", ".local/state/theme-mode"),
      "utf8",
    ).trim();
    return mode === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function renderGoodbye(sessionName?: string): string {
  const dark = themeMode() === "dark";
  const text = dark ? rgb(205, 214, 244) : rgb(76, 79, 105);
  const muted = dark ? rgb(166, 173, 200) : rgb(108, 111, 133);
  const accent = dark ? rgb(203, 166, 247) : rgb(136, 57, 239);

  // This is Pi's native four-cell logo, rendered as two half-block rows.
  const coral = rgb(228, 138, 122);
  const blue = rgb(79, 142, 179);
  const yellow = rgb(234, 182, 93);
  const logoTop = `${coral}${bg(79, 142, 179)}▀${reset}${coral}▀█${reset} `;
  const logoBottom = `${blue}█▀${reset} ${yellow}█${reset}`;
  const name = sessionName?.trim() || "Unnamed session";

  return [
    "",
    `${logoTop}  ${bold}${accent}Until next time.${reset}`,
    `${logoBottom}  ${muted}Session:${reset} ${text}${name}${reset}`,
    "",
  ].join("\n");
}

export default function goodbye(pi: any): void {
  pi.on("session_shutdown", (event: any, ctx: any) => {
    if (ctx?.mode !== "tui" || event?.reason !== "quit") return;
    if (!ctx?.sessionManager?.getSessionFile?.()) return;
    process.stdout.write(renderGoodbye(ctx.sessionManager.getSessionName?.()));
  });
}
