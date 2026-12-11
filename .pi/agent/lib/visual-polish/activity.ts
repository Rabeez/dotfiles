import { UI_COLORS } from "./colors.ts";
export function activityMessage(theme: any, label: string, level: string, elapsedSeconds: number, interruptConfirm = false, counts = ""): string {
  const hint = theme.fg(interruptConfirm ? UI_COLORS.warning : UI_COLORS.subtle, interruptConfirm ? "esc again" : "esc interrupt");
  return `${label} · ${level} · ${elapsedSeconds}s · ${hint}${counts ? `\n  ${theme.fg(UI_COLORS.muted, counts)}` : ""}`;
}

/** Ephemeral accounting only: never inserts or coalesces transcript entries. */
export class ActivitySummary {
  private active = new Map<string, string>();
  private completed = new Map<string, number>();
  private failures = 0;

  reset(): void { this.active.clear(); this.completed.clear(); this.failures = 0; }

  start(event: any): void {
    if (event.parentToolCallId) return;
    this.active.set(event.toolCallId, this.category(event.toolName));
  }

  end(event: any): void {
    if (event.parentToolCallId) return;
    const category = this.active.get(event.toolCallId) ?? this.category(event.toolName);
    this.active.delete(event.toolCallId);
    this.completed.set(category, (this.completed.get(category) ?? 0) + 1);
    if (event.isError) this.failures++;
  }

  get running(): boolean { return this.active.size > 0; }

  label(fallback: string): string {
    const counts = this.counts();
    const active = [...this.active.values()];
    const phase = active.includes("command") ? "Running command" : active.includes("agent") ? "Delegating" : active.length ? "Exploring" : fallback;
    return [phase, ...counts].join(" · ");
  }

  phase(fallback: string): string { return this.label(fallback).split(" · ")[0]; }

  counts(): string[] {
    const counts = [...this.completed.entries()].map(([label, count]) => `${count} ${label}${count === 1 ? "" : label === "search" ? "es" : "s"}`);
    if (this.failures) counts.push(`${this.failures} failed`);
    return counts;
  }

  private category(name: string): string {
    if (name === "read") return "read";
    if (/search|grep|find|references/.test(name)) return "search";
    if (name === "bash") return "command";
    if (name === "subagent") return "agent";
    if (/write|edit|apply_patch/.test(name)) return "change";
    return "operation";
  }
}
