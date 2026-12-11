import { UI_COLORS } from "./colors.ts";
export type UsageColor = "muted" | "warning" | "error";

/** Don't round a label across a warning boundary while its color stays neutral. */
export function usagePercentLabel(percent: number | null | undefined, metric: "context" | "quota"): string {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return "?%";
  const value = Math.max(0, Math.min(100, percent));
  const rounded = Math.round(value);
  const token = metric === "context" ? contextPressureToken : quotaPressureToken;
  return `${token(rounded) === token(value) ? rounded : Math.floor(value)}%`;
}

export function contextPressureToken(percent: number | null | undefined): UsageColor {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return UI_COLORS.muted;
  return percent >= 75 ? UI_COLORS.error : percent >= 60 ? UI_COLORS.warning : UI_COLORS.muted;
}

export function quotaPressureToken(usedPercent: number | null | undefined, limited = false): UsageColor {
  if (limited) return UI_COLORS.error;
  if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent)) return UI_COLORS.muted;
  return usedPercent >= 90 ? UI_COLORS.error : usedPercent >= 80 ? UI_COLORS.warning : UI_COLORS.muted;
}
