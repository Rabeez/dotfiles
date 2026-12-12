import { UI_COLORS } from "./colors.ts";
import {
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";

export function fitFooterLine(left: string, right: string, width: number): string {
  if (width <= 0) return "";
  if (visibleWidth(right) >= width) return truncateToWidth(right, width, "…");
  const leftWidth = Math.max(0, width - visibleWidth(right) - 1);
  const fittedLeft = truncateToWidth(left, leftWidth, "…");
  const gap = " ".repeat(Math.max(1, width - visibleWidth(fittedLeft) - visibleWidth(right)));
  return truncateToWidth(`${fittedLeft}${gap}${right}`, width, "…");
}

export function footerIndicators(theme: any, readOnly: boolean, autoApprove: boolean): string {
  return (readOnly ? theme.fg(UI_COLORS.secondary, "󰷪 ") : "") +
    (autoApprove ? theme.fg(UI_COLORS.orange, " ") : "");
}

export function footerLayout(theme: any, options: {
  compact: boolean;
  sidebarVisible: boolean;
  indicators: string;
  location: string;
  statuses: string;
  controlIndicator: string;
  context: string;
  contextToken: string;
  quota?: string;
  quotaToken?: string;
  usingCredits?: boolean;
  provider: string;
  model: string;
  thinking: string;
}): { left: string; right: string } {
  const leftParts = [];
  if (!options.compact) {
    if (!options.sidebarVisible) leftParts.push(options.location);
    if (options.statuses) leftParts.push(options.statuses);
  }

  const showQuota = !options.compact || options.provider === "openai-codex" || options.usingCredits ||
    options.quotaToken === "warning" || options.quotaToken === "error";
  const rightParts = [
    options.controlIndicator,
    theme.fg(options.contextToken, options.context),
    options.quota && showQuota ? theme.fg(options.quotaToken ?? UI_COLORS.muted, options.quota) : "",
    theme.fg(UI_COLORS.text, options.compact ? options.model : `${options.provider}/${options.model}`),
  ].filter(Boolean);
  if (!options.compact) rightParts.push(theme.getThinkingBorderColor(options.thinking)(options.thinking));

  return {
    left: options.indicators + leftParts.filter(Boolean).join(theme.fg(UI_COLORS.subtle, " · ")),
    right: rightParts.join(theme.fg(UI_COLORS.subtle, " · ")),
  };
}
