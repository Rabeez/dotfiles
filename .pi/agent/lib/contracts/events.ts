export const EVENTS = {
  btwOpen: "local-btw/open/v1",
  readOnlyToggle: "local-read-only/toggle/v1",
  readOnly: "local-read-only/status/v1",
  autoApproveToggle: "local-security/auto-approve-toggle/v1",
  autoApprove: "local-security/auto-approve/v1",
  subagentRole: "local-subagent/role/v1",
  liveWorkSnapshot: "local-live-work/snapshot/v1",
  openWatcherFleet: "local-live-work/open-watchers/v1",
  editorControlHint: "local-editor/control-hint/v1",
  sidebarToggle: "local-sidebar/toggle/v1",
  sidebarMode: "local-sidebar/mode/v1",
  performance: "local-sidebar/performance/v1",
  lspStatus: "local-lsp/status/v1",
  lspStatusRequest: "local-lsp/status-request/v1",
  mcpStatus: "local-mcp/status/v1",
  mcpStatusRequest: "local-mcp/status-request/v1",
  footerStatus: "local-footer/status/v1",
  providerUsage: "local-context/provider-usage/v1",
  providerUsageRefresh: "local-context/provider-usage-refresh/v1",
  reasoningDisplayToggle: "local-reasoning/toggle-display/v1",
  reasoningDisplay: "local-reasoning/display/v1",
  todoUpdated: "local-todo/updated/v1",
} as const;

export type SidebarMode = "auto" | "show" | "hide";
export type EditorControlHint = "clear" | "interrupt-confirm" | "exit-confirm";
