import { HANDOFF_COMMANDS } from "../../../../custom_agent_stuff/lib/handoff.ts";
import type { Keybinding } from "@earendil-works/pi-tui";
import { SIDEBAR_SHORTCUT } from "../keybinding-display.ts";
import type { ReasoningDisplayMode } from "../config/appearance.ts";

export interface PaletteItem {
  id: string;
  label: string;
  description: string;
  category: string;
  colorToken?: string;
  keybinding?: Keybinding;
  shortcut?: string;
}

export const SPLIT_SESSION_ACTIONS = [
  { id: "empty", label: "Start empty", nativeCommandLabel: "/new", colorToken: "accent", description: "Starts an empty conversation. The current session stays saved and can be resumed later.", behavior: "History copied: none · New session file: yes" },
  { id: "fork", label: "Fork from earlier message", nativeCommandLabel: "/fork", colorToken: "bashMode", description: "Selects an earlier user message and creates separate work from that point.", behavior: "History copied: through selected point · New session file: yes" },
  { id: "clone", label: "Clone current conversation", nativeCommandLabel: "/clone", colorToken: "toolTitle", description: "Copies the complete active branch into a separate session at its current state.", behavior: "History copied: complete active branch · New session file: yes" },
] as const;

export type SplitSessionAction = (typeof SPLIT_SESSION_ACTIONS)[number];

export const PALETTE_ITEMS: PaletteItem[] = [
  { id: "editor.open", keybinding: "app.editor.external", label: "Open Editor", description: "Open the current prompt draft in your configured external editor. Save and close the editor to bring the edited text back without sending it.", category: "CHAT" },
  { id: "conversation.btw", label: "Ask a side question", description: "Ask a side question using the current conversation as background. Pi shows the answer in chat but leaves it out of the context used for later replies.", category: "CHAT" },
  { id: "mode.read-only", label: "Toggle read-only mode", description: "Switch between normal editing and read-only mode. Turning it on blocks future edits and other mutating tool calls, but does not stop tools already running.", category: "MODE" },
  { id: "appearance.reasoning", label: "Reasoning display", description: "Switch between showing full reasoning in chat and a compact icon with a count. This changes what you see, not how much the model thinks.", category: "VIEW" },
  { id: "security.auto-approve", label: "Toggle auto-approve permissions", description: "Turn automatic approval of protected actions on or off for this session. When on, Pi skips those confirmation prompts; read-only restrictions still apply.", category: "MODE" },
  { id: "subagent.select", label: "Select preferred subagent", description: "Choose the preferred role for future delegated tasks when that role fits. This does not switch the agent you are chatting with or start a subagent.", category: "AGENTS" },
  { id: "sidebar.toggle", shortcut: SIDEBAR_SHORTCUT, label: "Toggle sidebar", description: "Hide the sidebar if it’s visible, or show it if it’s hidden. This overrides automatic visibility until you choose /sidebar auto or reload Pi.", category: "VIEW" },
  { id: "usage.refresh", label: "Refresh usage", description: "Fetch fresh quota data for the active provider and update the sidebar’s Context section. Pi keeps working while the data loads.", category: "VIEW" },
  { id: "skills.browse", label: "Browse skills", description: "Browse the skills Pi can discover and open their instructions to read them. Browsing does not invoke a skill or add its instructions to the conversation.", category: "VIEW" },
  { id: "subagent.explain", label: "Explain subagents", description: "Compare what each subagent role is for and which tools it can use. This is a reference view; it does not change the preferred role.", category: "AGENTS" },
  { id: "subagent.fleet", label: "Open Subagent Fleet", description: "Browse delegated tasks and read each agent’s live activity or final response. Expand the pinned summary to see run details.", category: "AGENTS" },
  { id: "watcher.fleet", label: "Open Watcher Fleet", description: "Browse active watches and polls, follow what they’re waiting for, and expand the pinned summary for timing details. Opening the view does not interrupt the wait.", category: "VIEW" },
  { id: "model.favorites", label: "Favorite models", description: "Choose from your curated list of models. A successful switch changes the active model and saves it as the default for future Pi sessions.", category: "MODEL" },
  { id: "model.choose", keybinding: "app.model.select", label: "Choose model", description: "Search Pi's model catalog by model or provider and select a model. Use this when the model you want isn't in Favorites.", category: "MODEL" },
  { id: "model.thinking", label: "Model thinking mode", description: "Choose how much reasoning effort the active model should use, where supported. Higher levels can take longer; this does not change how reasoning is displayed.", category: "MODEL" },
  { id: "session.new", keybinding: "app.session.new", label: "New session", description: "Start a fresh conversation with no copied history, just like /new. The current session stays saved and can be resumed later.", category: "SESSION" },
  { id: "session.switch", keybinding: "app.session.resume", label: "Switch session", description: "Find and resume a saved session in this project. Switching away while Pi is responding stops that response.", category: "SESSION" },
  { id: "session.copy-id", label: "Copy session ID", description: "Copy the current session’s full ID to the system clipboard. This works while the agent is running.", category: "SESSION" },
  { id: "session.rename", label: "Rename session", description: "Give this conversation a name that is easy to find in the session picker. Renaming does not change its messages.", category: "SESSION" },
  { id: "session.split", label: "Split session", description: "Start empty, fork from an earlier message, or clone the current branch. Each option opens a separate session and leaves the original saved.", category: "SESSION" },
  ...HANDOFF_COMMANDS.map(({ name, title, launch }) => ({
    id: `session.${name}`, label: title, category: "SESSION",
    description: launch
      ? "Save a Markdown brief and start a fresh session that uses it to begin work. The new session starts with auto-approve on; this one stays saved."
      : "Save a Markdown brief with the decisions, implementation steps, and checks from this conversation. Stay here without starting a new session.",
  })),
  { id: "session.tree", keybinding: "app.session.tree", label: "Navigate session tree", description: "Browse this conversation and jump to another point or branch without deleting history. Pi asks before stopping active work to make the jump.", category: "SESSION" },
  { id: "session.compact", label: "Compact context", description: "Summarize older messages to make room in the model’s context window. The original conversation remains in the saved session.", category: "SESSION" },
  { id: "mcp.manage", label: "Manage MCP servers", description: "See which MCP servers are connected, then connect or disable servers and choose how their tools are exposed to Pi.", category: "TOOLS" },
  { id: "lsp.manage", label: "Manage language servers", description: "Enable or disable a configured language server for code lookup and diagnostics. Pi saves the setting and reloads its extensions to apply it.", category: "TOOLS" },
  { id: "runtime.reload", label: "Reload configuration", description: "Pick up changes to Pi settings, extensions, prompts, skills, and themes without leaving the current conversation.", category: "SYSTEM" },
  { id: "app.quit", keybinding: "app.exit", label: "Quit Pi", description: "Exit Pi and return to the shell. If Pi is busy, it asks before scheduling the exit for after the current work finishes.", category: "SYSTEM" },
];

export function paletteItemsForReasoningMode(mode: ReasoningDisplayMode): PaletteItem[] {
  return PALETTE_ITEMS.map((item) => item.id === "appearance.reasoning"
    ? { ...item, label: `Reasoning display: ${mode}`, description: mode === "full"
        ? "Collapse reasoning in chat to an icon and count. The model still uses the same reasoning effort."
        : "Show full reasoning in chat instead of the compact icon and count. The model still uses the same reasoning effort." }
    : item);
}
