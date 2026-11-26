export const SESSION_ENTRIES = {
  planMode: "simple-plan-mode",
  planModeContext: "simple-plan-mode-context",
  autoApprove: "local-security-auto-approve",
  sidebarFiles: "local-sidebar-files",
  btw: "btw-side-question",
} as const;

export function latestCustomEntry<T>(entries: unknown, customType: string): T | undefined {
  if (!Array.isArray(entries)) return undefined;
  return entries
    .filter((entry: any) => entry?.type === "custom" && entry.customType === customType)
    .at(-1)?.data as T | undefined;
}
