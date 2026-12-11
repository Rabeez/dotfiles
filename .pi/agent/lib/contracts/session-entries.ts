export const SESSION_ENTRIES = {
  readOnly: "local-read-only",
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
