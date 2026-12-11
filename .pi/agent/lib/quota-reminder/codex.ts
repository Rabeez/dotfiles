import { MAX_WAIT_MS, type QuotaRead, type QuotaSnapshot, type QuotaWindow } from "./timer.ts";

export const CODEX_PROVIDER = "openai-codex";
const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

export function codexQuotaFailure(message: string, now = Date.now()): { estimate?: number } | undefined {
  // Pi currently exposes the friendly error, not the JSON body of HTTP errors.
  // That wording can also cover an ordinary Codex 429. A missing countdown
  // must therefore be corroborated by an exhausted window with a reset time.
  const friendly = /^You have hit your ChatGPT usage limit(?: \([^()\n]+\))?\.(?: Try again in ~(\d+) min\.)?$/i;
  const match = friendly.exec(message.trim());
  if (!match) return /\busage_limit_reached\b/i.test(message) ? {} : undefined;
  if (match[1] === undefined) return {};
  const duration = Number(match[1]) * 60_000;
  return duration <= MAX_WAIT_MS ? { estimate: now + duration + 30_000 } : {};
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function parseCodexQuota(data: unknown): QuotaSnapshot | undefined {
  const root = record(data);
  if (record(root?.spend_control)?.reached === true) return { windows: [], blocked: true, hardCap: true };
  const limit = record(root?.rate_limit ?? root?.rate_limits);
  if (!limit) return undefined;
  const windows: QuotaWindow[] = [];
  for (const [key, value] of [
    ["primary", limit.primary_window ?? limit.primary ?? limit.five_hour_limit ?? limit.five_hour],
    ["secondary", limit.secondary_window ?? limit.secondary ?? limit.weekly_limit ?? limit.weekly],
  ] as const) {
    if (value == null) continue;
    const window = record(value);
    if (!window) return undefined;
    const left = number(window.percent_left ?? window.remaining_percent);
    const used = left === undefined ? number(window.used_percent) : 100 - left;
    if (used === undefined || used < 0) return undefined;
    const seconds = number(window.reset_at);
    windows.push({
      key,
      exhausted: used >= 100,
      resetsAt: seconds === undefined ? number(window.reset_time_ms) : seconds * 1000,
    });
  }
  return {
    windows,
    blocked: limit.allowed === false || limit.limit_reached === true,
    hardCap: false,
  };
}

function accountIdFor(token: string): string | undefined {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const payload = record(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
    const account = record(payload?.["https://api.openai.com/auth"])?.chatgpt_account_id;
    return typeof account === "string" && account ? account : undefined;
  } catch {
    return undefined;
  }
}

// The same no-prompt usage endpoint the installed pi-quotas package uses.
// Resolve OAuth via Pi's registry, not by reading credentials from disk or
// depending on private imports into a pinned pi-quotas installation.
export function codexQuotaReader(getToken: () => Promise<string | undefined>, request = fetch): QuotaRead {
  let account: string | undefined;
  return async (signal) => {
    const token = await getToken();
    if (!token || signal.aborted) return undefined;
    const accountId = accountIdFor(token);
    if (!accountId || (account && accountId !== account)) return undefined;
    account = accountId;
    const response = await request(USAGE_URL, {
      method: "GET",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${token}`,
        "ChatGPT-Account-Id": accountId,
        Accept: "application/json",
        Origin: "https://chatgpt.com",
        Referer: "https://chatgpt.com/",
        "User-Agent": "Mozilla/5.0",
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
    });
    return response.ok ? parseCodexQuota(await response.json()) : undefined;
  };
}
