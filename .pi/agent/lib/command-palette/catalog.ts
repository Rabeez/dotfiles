export interface PaletteItem {
  id: string;
  label: string;
  description: string;
  category: string;
  colorToken?: string;
}

export const SPLIT_SESSION_ACTIONS = [
  { id: "empty", label: "Start empty", nativeCommandLabel: "/new", colorToken: "accent", description: "Starts an empty conversation. The current session stays saved and can be resumed later.", behavior: "History copied: none · New session file: yes" },
  { id: "fork", label: "Fork from earlier message", nativeCommandLabel: "/fork", colorToken: "bashMode", description: "Selects an earlier user message and creates separate work from that point.", behavior: "History copied: through selected point · New session file: yes" },
  { id: "clone", label: "Clone current conversation", nativeCommandLabel: "/clone", colorToken: "toolTitle", description: "Copies the complete active branch into a separate session at its current state.", behavior: "History copied: complete active branch · New session file: yes" },
  { id: "handoff", label: "Focused handoff", nativeCommandLabel: "/handoff", colorToken: "muted", description: "Generates an editable, focused prompt for a fresh parent-linked session.", behavior: "History copied: summarized prompt only · New session file: yes" },
] as const;

export type SplitSessionAction = (typeof SPLIT_SESSION_ACTIONS)[number];

export const PALETTE_ITEMS: PaletteItem[] = [
  { id: "conversation.btw", label: "Ask a side question", description: "Get an answer without changing main context", category: "CHAT" },
  { id: "mode.plan", label: "Toggle plan mode", description: "Switch read-only exploration mode on or off", category: "MODE" },
  { id: "security.auto-approve", label: "Toggle auto-approve", description: "Bypass protected-action prompts for this session", category: "MODE" },
  { id: "subagent.select", label: "Select preferred subagent", description: "Choose the default role for future delegation", category: "AGENTS" },
  { id: "subagent.explain", label: "Explain subagents", description: "Read the six roles and their tool access", category: "AGENTS" },
  { id: "subagent.fleet", label: "Open subagent fleet", description: "Inspect running children and their transcripts", category: "AGENTS" },
  { id: "model.favorites", label: "Favorite models", description: "Switch model and make it the global default", category: "MODEL" },
  { id: "session.switch", label: "Switch session", description: "Resume another session in this project", category: "SESSION" },
  { id: "session.rename", label: "Rename session", description: "Set a friendly name for this session", category: "SESSION" },
  { id: "session.split", label: "Split session", description: "Create and enter a new session with chosen history", category: "SESSION" },
  { id: "session.tree", label: "Navigate session tree", description: "Move within branches of the current session", category: "SESSION" },
  { id: "session.compact", label: "Compact context", description: "Summarize older context to free tokens", category: "SESSION" },
  { id: "mcp.manage", label: "Manage MCP servers", description: "Connect, disable, or change tool exposure", category: "TOOLS" },
  { id: "lsp.manage", label: "Manage language servers", description: "Enable or disable configured LSPs", category: "TOOLS" },
  { id: "runtime.reload", label: "Reload configuration", description: "Reload extensions, prompts, skills, and themes", category: "SYSTEM" },
  { id: "app.quit", label: "Quit Pi", description: "Close the current Pi session", category: "SYSTEM" },
];

export const IDLE_ONLY_PALETTE_ACTIONS = new Set([
  "conversation.btw", "mode.plan", "subagent.fleet", "session.split", "session.tree",
  "session.compact", "mcp.manage", "lsp.manage", "runtime.reload",
]);
