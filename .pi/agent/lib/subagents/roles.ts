export type SubagentRoleId =
  | "scout"
  | "researcher"
  | "worker"
  | "reviewer"
  | "oracle"
  | "delegate";

export interface SubagentRoleDefinition {
  id: SubagentRoleId;
  label: string;
  colorToken: string;
  description: string;
  access: string;
}

export const SUBAGENT_ROLES: SubagentRoleDefinition[] = [
  { id: "scout", label: "scout", colorToken: "border", description: "Maps unfamiliar code quickly and returns the smallest useful handoff: entry points, data flow, risks, and where to start.", access: "Read: yes · Web: no · Repo edits: no · Shell: inspect only" },
  { id: "researcher", label: "researcher", colorToken: "thinkingMedium", description: "Searches authoritative web sources, validates important claims, and produces a concise research brief with uncertainty called out.", access: "Read: yes · Web: yes · Repo edits: no · Shell: no" },
  { id: "worker", label: "worker", colorToken: "success", description: "Implements one approved, bounded slice with minimal edits and verification, escalating decisions instead of guessing.", access: "Read: yes · Web: no · Repo edits: yes · Shell: yes" },
  { id: "reviewer", label: "reviewer", colorToken: "warning", description: "Independently checks diffs or plans for correctness, regressions, test gaps, and unnecessary complexity using evidence-first findings.", access: "Read: yes · Web: no · Repo edits: no · Shell: no · Diff: yes" },
  { id: "oracle", label: "oracle", colorToken: "accent", description: "Provides a high-context second opinion, challenges assumptions, and protects prior decisions before risky work begins.", access: "Read: yes · Web: no · Repo edits: no · Shell: inspect only" },
  { id: "delegate", label: "delegate", colorToken: "bashMode", description: "Handles a general bounded task close to the parent agent's behavior when no narrower specialist is a better fit.", access: "Read: yes · Web: no · Repo edits: yes · Shell: yes" },
];

export function isSubagentRole(value: unknown): value is SubagentRoleId {
  return SUBAGENT_ROLES.some((role) => role.id === value);
}

export function preferredRoleGuidance(role: SubagentRoleId): string {
  return `The preferred role is \`${role}\`. When delegation is authorized and this role fits, prefer it. Use a different specialist when the task clearly calls for one.`;
}
