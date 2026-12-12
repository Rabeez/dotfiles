import { UI_COLORS } from "./colors.ts";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { contextPressureToken, quotaPressureToken, usagePercentLabel, type UsageColor } from "./usage-colors.ts";

// Adapter for the pinned pi-quotas 0.5.0 status API. Consume its existing status
// rather than reading credentials, adding API requests, or patching the package.
export const QUOTA_STATUS_KEY = "pi-quotas-usage";
export const TOKEN_STATUS_KEY = "pi-quotas-token-status";

interface UsageWindow {
  label: string;
  usedPercent: number | null;
  creditBalance?: string;
  limited: boolean;
  detail: string;
  displayDetail?: string;
}

export interface ProviderUsage {
  details: string[];
  summary: string;
  token: UsageColor;
  usingCredits?: boolean;
}

function windowsFromStatus(status: string): UsageWindow[] {
  const windows: UsageWindow[] = [];
  // Percentages and bare counts in pi-quotas are REMAINING; currency ratios
  // are USED except credits, where pi-quotas repeats the balance as the
  // denominator. That is not a consumption limit.
  const pattern = /(?:^|\s)([^:]+?):\s*(REACHED|OK|\$?[\d,.]+(?:\/\$?[\d,.]+|%)?)(?:\s+(left|used))?(?:\s*(!))?(?:\s*\(↺[^)]*\))?(?:\s*(!))?/g;
  for (const match of status.matchAll(pattern)) {
    const label = match[1].trim().toLowerCase();
    const value = match[2];
    const qualifier = match[3];
    let usedPercent: number | null = null;
    let creditBalance: string | undefined;
    if (label === "credits") {
      const balance = value.split("/")[0];
      const amount = Number(balance.replace(/[$,]/g, ""));
      if (balance.startsWith("$") && Number.isFinite(amount) && amount >= 0 &&
          qualifier !== "used" && (value === balance || value === `${balance}/${balance}`)) {
        creditBalance = balance;
      }
    } else if (value === "REACHED") usedPercent = 100;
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
      label,
      usedPercent,
      creditBalance,
      limited: Boolean(match[4] || match[5]) || value === "REACHED",
      detail: match[0].trim(),
      displayDetail: creditBalance === undefined ? undefined : match[0].trim().replace(value, creditBalance),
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

function codexFreeQuotaExhausted(windows: UsageWindow[]): boolean {
  return windows.some((window) => /^\d+[smhdw]$/.test(window.label) &&
    (window.usedPercent === 100 || window.limited));
}

function quotaCandidates(windows: UsageWindow[], provider: string, model: string): UsageWindow[] {
  const includeCap = provider !== "openai-codex" || codexFreeQuotaExhausted(windows);
  return windows.filter((window) => window.usedPercent !== null && relevant(window, provider, model) &&
    (window.label !== "cap" || includeCap));
}

/** Numeric windows for threshold transitions, before display rounding. */
export function providerQuotaWindows(raw: string, provider: string, model = ""): Array<{ label: string; usedPercent: number; limited: boolean; detail: string }> {
  return quotaCandidates(windowsFromStatus(stripTerminalSequences(raw)), provider, model)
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
    ? windows.map((window) => window.displayDetail ?? window.detail)
    : [plain];
  const credits = windows.find((window) => window.creditBalance && Number(window.creditBalance.replace(/[$,]/g, "")) > 0 && !window.limited);
  const canUseCredits = provider !== "openai-codex" || codexFreeQuotaExhausted(windows);
  if (canUseCredits && credits && !windows.some((window) => window.label === "cap" && window.limited)) {
    return { details, summary: `${credits.creditBalance} credits`, token: "muted", usingCredits: true };
  }
  const candidates = quotaCandidates(windows, provider, model);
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

/** Sidebar windows show remaining quota; color by the equivalent used-context thresholds. */
export function providerUsageDetailToken(detail: string): UsageColor {
  const windows = windowsFromStatus(stripTerminalSequences(detail));
  const tokens = windows.map((window) => window.limited ? UI_COLORS.error : contextPressureToken(window.usedPercent));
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
