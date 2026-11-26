import {
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { SUBAGENT_ROLES, type SubagentRoleId } from "../subagents/roles.ts";

export function fitFooterLine(left: string, right: string, width: number): string {
  if (width <= 0) return "";
  if (visibleWidth(right) >= width) return truncateToWidth(right, width, "…");
  const leftWidth = Math.max(0, width - visibleWidth(right) - 1);
  const fittedLeft = truncateToWidth(left, leftWidth, "…");
  const gap = " ".repeat(Math.max(1, width - visibleWidth(fittedLeft) - visibleWidth(right)));
  return truncateToWidth(`${fittedLeft}${gap}${right}`, width, "…");
}

export function modeCapsule(theme: any, planEnabled: boolean): string {
  const token = planEnabled ? "accent" : "border";
  const background = theme.colors[token];
  const label = planEnabled ? "PLAN" : "BUILD";
  const body = ` ${label.padEnd(5)} `;
  return `${theme.fg(token, "")}${theme.style(body, {
    fg: theme.colors.userMessageBg,
    bg: background,
    bold: true,
  })}${theme.fg(token, "")}`;
}

export function footerSections(theme: any, planEnabled: boolean, roleId: SubagentRoleId): string {
  const modeToken = planEnabled ? "accent" : "border";
  const modeBackground = theme.colors[modeToken];
  const modeLabel = planEnabled ? "PLAN" : "BUILD";
  const role = SUBAGENT_ROLES.find((candidate) => candidate.id === roleId) ?? SUBAGENT_ROLES.at(-1)!;
  const left = theme.fg(modeToken, "");
  const mode = theme.style(` ${modeLabel.padEnd(5)} `, {
    fg: theme.colors.userMessageBg,
    bg: modeBackground,
    bold: true,
  });
  const transition = theme.fg(modeToken, "");
  const agent = theme.bold(theme.fg(role.colorToken, ` ${role.label} `));
  const right = theme.style("", { fg: theme.colors.borderMuted, inverse: true });
  return `${left}${mode}${transition}${agent}${right}`;
}

export function footerLayout(theme: any, options: {
  compact: boolean;
  sidebarVisible: boolean;
  mode: string;
  location: string;
  statuses: string;
  autoApproveIndicator: string;
  controlIndicator: string;
  context: string;
  contextToken: string;
  provider: string;
  model: string;
  thinking: string;
}): { left: string; right: string } {
  const leftParts = [options.mode];
  if (!options.compact) {
    if (!options.sidebarVisible) leftParts.push(options.location);
    if (options.statuses) leftParts.push(options.statuses);
  }

  const rightParts = [
    options.controlIndicator,
    options.autoApproveIndicator,
    theme.fg(options.contextToken, options.context),
    theme.fg("text", options.compact ? options.model : `${options.provider}/${options.model}`),
  ].filter(Boolean);
  if (!options.compact) rightParts.push(theme.getThinkingBorderColor(options.thinking)(options.thinking));

  return {
    left: leftParts.filter(Boolean).join("  "),
    right: rightParts.join(theme.fg("dim", " · ")),
  };
}
