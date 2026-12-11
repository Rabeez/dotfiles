import type { ModifiedFile } from "./modified-files.ts";
import type { TodoItem } from "../todo/state.ts";

export interface SidebarState {
  title: string;
  cwd: string;
  contextTokens: number;
  contextPercent: number | null;
  provider?: string;
  providerUsage?: string[];
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cost: number;
  turns: number;
  startedAt: number;
  lastTokensPerSecond: number | null;
  todos: TodoItem[];
  modifiedFiles: ModifiedFile[];
  mcpServers: Array<{ name: string; connected: boolean; state?: string }>;
  lspServers: string[];
  disconnectedLspServers?: string[];
  performanceStatuses?: string[];
}

