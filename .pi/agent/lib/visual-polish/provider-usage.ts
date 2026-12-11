import { UI_COLORS } from "./colors.ts";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { quotaPressureToken, usagePercentLabel, type UsageColor } from "./usage-colors.ts";

// Adapter for the pinned pi-quotas 0.5.0 status API. Consume its existing status
// rather than reading credentials, adding API requests, or patching the package.
export const QUOTA_STATUS_KEY = "pi-quotas-usage";
export const TOKEN_STATUS_KEY = "pi-quotas-token-status";

interface UsageWindow {
  label: string;
  usedPercent: number | null;
  limited: boolean;
  detail: string;
}

export interface ProviderUsage {
  details: string[];
  summary: string;
  token: "muted" | "warning" | "error";
}

function windowsFromStatus(status: string): UsageWindow[] {
  const windows: UsageWindow[] = [];
  // Percentages and bare counts in pi-quotas are REMAINING; currency ratios
  // are USED. Keep reset times and all original values in the sidebar only.
  const pattern = /(?:^|\s)([^:]+?):\s*(REACHED|OK|\$?[\d,.]+(?:\/\$?[\d,.]+|%)?)(?:\s+(left|used))?(?:\s*(!))?(?:\s*\(↺[^)]*\))?(?:\s*(!))?/g;
  for (const match of status.matchAll(pattern)) {
    const value = match[2];
    let usedPercent: number | null = null;
    if (value === "REACHED") usedPercent = 100;
    else if (value.endsWith("%")) usedPercent = match[3] === "used" ? Number(value.slice(0, -1)) : 100 - Number(value.slice(0, -1));
    else if (value.includes("/")) {
      const [amount, limit] = value.replace(/[$,]/g, "").split("/").map(Number);
      if (Number.isFinite(amount) && Number.isFinite(limit) && limit > 0) {
        const used = match[3] === "used" || (match[3] !== "left" && value.startsWith("$"));
        usedPercent = 100 * (used ? amount / limit : 1 - amount / limit);
      }
    }
    if (usedPercent !== null) {
      usedPercent = Number.isFinite(usedPercent) ? Math.max(0, Math.min(100, usedPercent)) : null;
    }
    windows.push({
      label: match[1].trim().toLowerCase(),
      usedPercent,
      limited: Boolean(match[4] || match[5]) || value === "REACHED",
      detail: match[0].trim(),
    });
  }
  return windows;
}

function duration(label: string): number {
  const match = label.match(/^(\d+(?:\.\d+)?)(m|h|d|w)\b/);
  if (match) return Number(match[1]) * ({ m: 60, h: 3600, d: 86400, w: 604800 }[match[2]] ?? 1);
  if (/daily|\/ day/.test(label)) return 86400;
  if (/week/.test(label)) return 604800;
  if (/month|budget|premium|chat|comp/.test(label)) return 2592000;
  return Number.POSITIVE_INFINITY;
}

function relevant(window: UsageWindow, provider: string, model: string): boolean {
  const label = window.label;
  // Search/tool/overage allowances aren't the active model's request budget.
  if (/search|tools|web|extra/.test(label)) return false;
  if (provider === "github-copilot") return label === "premium";
  if (provider === "anthropic") {
    if (/opus/.test(model) && /son/.test(label)) return false;
    if (/sonnet/.test(model) && /opus/.test(label)) return false;
  }
  return true;
}

/** Numeric windows for threshold transitions, before display rounding. */
export function providerQuotaWindows(raw: string, provider: string, model = ""): Array<{ label: string; usedPercent: number; limited: boolean; detail: string }> {
  return windowsFromStatus(stripTerminalSequences(raw)).filter((window) => window.usedPercent !== null && relevant(window, provider, model))
    .map((window) => ({ label: window.label, usedPercent: window.usedPercent!, limited: window.limited, detail: window.detail }));
}

export function summarizeProviderUsage(raw: string, provider: string, model = ""): ProviderUsage {
  const plain = stripTerminalSequences(raw).trim();
  if (!plain) return { details: [], summary: "", token: "muted" };
  const windows = windowsFromStatus(plain);
  // Preserve unfamiliar fields/format changes verbatim; never silently lose
  // provider details or invent a percentage for a balance with no denominator.
  const normalized = (text: string) => text.replace(/\s+/g, " ").trim();
  const details = windows.length && normalized(windows.map((window) => window.detail).join(" ")) === normalized(plain)
    ? windows.map((window) => window.detail)
    : [plain];
  const candidates = windows.filter((window) => window.usedPercent !== null && relevant(window, provider, model));
  candidates.sort((a, b) => {
    const severity = (window: UsageWindow) => ({ muted: 0, warning: 1, error: 2 }[quotaPressureToken(window.usedPercent, window.limited)]);
    if (severity(a) !== severity(b)) return severity(b) - severity(a);
    // A pressured long window must not disappear behind a healthy short one.
    // Within the same severity, prefer the shortest request window.
    return duration(a.label) - duration(b.label) || b.usedPercent! - a.usedPercent!;
  });
  const selected = candidates[0];
  if (!selected) return { details, summary: "", token: "muted" };
  const percent = usagePercentLabel(selected.usedPercent, "quota");
  return {
    details,
    summary: `${percent} quota used${selected.limited ? " !" : ""}`,
    token: quotaPressureToken(selected.usedPercent, selected.limited),
  };
}

/** The sidebar uses the same interpretation/thresholds as the footer. */
export function providerUsageDetailToken(detail: string): UsageColor {
  const windows = windowsFromStatus(stripTerminalSequences(detail));
  const tokens = windows.map((window) => quotaPressureToken(window.usedPercent, window.limited));
  return tokens.includes("error") ? UI_COLORS.error : tokens.includes("warning") ? UI_COLORS.warning : UI_COLORS.muted;
}

// pi-quotas clears/replaces its status asynchronously after a model switch.
// Do not briefly attribute the previous provider's displayed quota to the new
// provider. Identical ambiguous status text is omitted until it changes.
export class ProviderUsageTracker {
  private provider: string | undefined;
  private lastRaw = "";
  private blockedRaw = "";

  read(provider: string, raw: string): string {
    if (this.provider !== undefined && this.provider !== provider) this.blockedRaw = this.lastRaw;
    this.provider = provider;
    this.lastRaw = raw;
    if (!raw || raw !== this.blockedRaw) this.blockedRaw = "";
    return this.blockedRaw && raw === this.blockedRaw ? "" : raw;
  }
}
