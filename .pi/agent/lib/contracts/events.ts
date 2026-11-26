export const EVENTS = {
  btwOpen: "local-btw/open/v1",
  planToggle: "local-plan/toggle/v1",
  planMode: "local-plan/mode/v1",
  planReady: "local-plan/ready/v1",
  autoApproveToggle: "local-security/auto-approve-toggle/v1",
  autoApprove: "local-security/auto-approve/v1",
  subagentRole: "local-subagent/role/v1",
  editorControlHint: "local-editor/control-hint/v1",
  sidebarMode: "local-sidebar/mode/v1",
  todoUpdated: "local-todo/updated/v1",
} as const;

export type SidebarMode = "auto" | "show" | "hide";
export type EditorControlHint = "clear" | "interrupt-confirm" | "exit-confirm";
