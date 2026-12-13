import { Text, stripTerminalSequences } from "@earendil-works/pi-tui";
import { UI_COLORS } from "./colors.ts";

function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = stripTerminalSequences(value).replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").trim();
  return text === "[prompt redacted]" ? "" : text;
}

function list(value: unknown): any[] { return Array.isArray(value) ? value : []; }

export function subagentAssignments(tool: string, args: any, details: any, theme: any): Text | undefined {
  if (args?.action || details?.mode === "management") return undefined;
  const rows: string[] = [];
  const add = (name: unknown, task: unknown, key?: unknown) => {
    const text = clean(task);
    if (!text) return;
    const role = clean(name).replace(/\s+/g, " ") || "Subagent";
    const label = clean(key).replace(/\s+/g, " ");
    rows.push(`${theme.fg(UI_COLORS.primary, theme.bold(label ? `${role} · ${label}` : role))}: ${theme.fg(UI_COLORS.output, text)}`);
  };

  const addRun = (run: any) => {
    const agent = clean(run?.agent);
    const title = clean(run?.sessionName);
    const excerpt = title.startsWith(`${agent}: `) ? title.slice(agent.length + 2) : "";
    add(agent, clean(run?.task) || excerpt, run?.workflowKey);
  };

  const parallelTasks = args?.workflow === "parallel" ? args?.args?.tasks : undefined;
  const declaredSteps = [parallelTasks, args?.tasks, args?.chain].find(Array.isArray);
  if (tool === "subagent_launch") add(args?.agent, clean(details?.task) || args?.task, args?.key);
  else if (declaredSteps) {
    const children = declaredSteps.flatMap((step: any) => Array.isArray(step?.parallel) ? step.parallel : [step]);
    for (const [index, child] of children.entries()) {
      const label = clean(child?.label) || clean(child?.as);
      add(child?.agent, clean(child?.task) || args.task, `${index + 1}${label ? ` · ${label}` : ""}`);
    }
  } else if (args?.workflow !== undefined || details?.mode === "workflow") {
    list(details?.results).forEach(addRun);
    // Scripted workflows can decide their children at runtime. Before results
    // arrive, show any supplied plan as planned work, not as launched children.
    if (!rows.length) {
      for (const lane of list(details?.preflight?.lanes ?? args?.options?.preflight?.lanes ?? args?.preflight?.lanes)) {
        add("Planned lane", [clean(lane?.decision), clean(lane?.expectedOutput)].filter(Boolean).join(" · "), lane?.key);
      }
    }
  } else if (args?.agent) add(args.agent, args.task);
  else list(details?.results).forEach(addRun);

  return rows.length ? new Text([theme.fg(UI_COLORS.heading, theme.bold("Assignments")), ...rows].join("\n"), 0, 0) : undefined;
}
