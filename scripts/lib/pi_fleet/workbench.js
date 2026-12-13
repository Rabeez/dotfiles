import { Text, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { safeTerminalText } from "../shared/display-text.js";

export const ENTRY = "pi-fleet-lifecycle";
export const oneLine = (value) => safeTerminalText(String(value ?? "")).replace(/\s+/gu, " ").trim();

export function roleFor(item) {
    return oneLine(item.step?.agent ?? item.agent);
}

export function taskFor(item) {
    return oneLine(item.step?.label || item.task || item.description || item.activeChild?.description
        || item.control?.description || item.child?.sessionName?.replace(/^.+?: /, "")
        || item.activeChild?.sessionName?.replace(/^.+?: /, "")
        || item.control?.sessionName?.replace(/^.+?: /, ""));
}

export function assignmentFor(item, authored) {
    if (item.kind === "external" || isWrapper(item)) return "";
    const sessionTask = (name) => {
        const title = oneLine(name);
        const role = roleFor(item);
        return title === role ? "" : title.startsWith(`${role}: `) ? title.slice(role.length + 2) : title;
    };
    return [authored, item.step?.description, item.child?.description,
        sessionTask(item.child?.sessionName), sessionTask(item.step?.sessionName),
        sessionTask(item.activeChild?.sessionName), sessionTask(item.control?.sessionName),
        item.step?.label, item.activeChild?.description]
        .map(oneLine).find((value) => value && value !== "[prompt redacted]") || "";
}

export function assignmentHeader(task, width, theme) {
    if (!task) return [];
    const rows = wrapTextWithAnsi(`${theme.fg("accent", theme.bold("Task:"))} ${task}`, width);
    return rows.length <= 2 ? rows : [rows[0], truncateToWidth(rows.slice(1).join(" "), width, "…")];
}

export function phaseFor(item) {
    if (item.question) return "waiting";
    switch (item.state) {
        case "running": case "detached": return "running";
        case "pending": case "queued": return "queued";
        case "complete": case "completed": case "succeeded": return "done";
        case "failed": case "error": case "timeout": case "timed_out": return "failed";
        case "stopped": case "canceled": case "cancelled": case "aborted": case "interrupted": return "stopped";
        case "paused": case "waiting": case "blocked": case "needs_attention": return "waiting";
        default: return undefined;
    }
}

export const states = {
    running: ["", "accent", "running", "Started"],
    queued: ["◦", "muted", "queued", "Queued"],
    waiting: ["!", "warning", "needs input", "Needs input"],
    failed: ["×", "error", "failed", "Failed"],
    done: ["✓", "success", "done", "Finished"],
    stopped: ["■", "muted", "stopped", "Stopped"],
};

export function stableKey(item) {
    return item.kind.startsWith("foreground-") ? `foreground:${item.runId}:${item.index ?? 0}` : item.key;
}

export function isWrapper(item) {
    return item.kind === "async" && item.run.mode === "workflow" && !item.step;
}

export function attachQuestions(items, questions) {
    const requests = new Map();
    for (const request of questions ?? []) {
        if (request.expectsReply) requests.set(`${request.runId}:${request.childIndex}`, request);
    }
    return items.map(item => {
        const question = requests.get(`${item.runId}:${item.index ?? 0}`);
        return question ? { ...item, question } : item;
    });
}

export function countsText(items, theme, { includeDone = true, reviewed = new Set() } = {}) {
    const counts = {};
    for (const item of items) {
        if (isWrapper(item) || item.kind === "external") continue;
        const phase = phaseFor(item);
        if (!phase || (phase === "failed" && reviewed.has(stableKey(item)))) continue;
        counts[phase] = (counts[phase] ?? 0) + 1;
    }
    const order = ["waiting", "failed", "running", "queued", ...(includeDone ? ["done"] : [])];
    return order.filter(phase => counts[phase]).map(phase => {
        const [glyph, tone, label] = states[phase];
        return theme.fg(tone, `${glyph} ${counts[phase]} ${label}`);
    }).join(theme.fg("dim", " · "));
}

export function orderRoster(items, previous, needsAttention) {
    const order = new Map(previous.map((key, index) => [key, index]));
    const rank = (item) => order.get(stableKey(item)) ?? Infinity;
    const ordered = [...items].sort((a, b) => rank(a) - rank(b) || 0);
    const wrappers = new Set(ordered.filter(isWrapper).map(item => item.runId));
    const parent = item => item.control?.parentWorkflowRunId ?? item.run?.parentWorkflowRunId;
    return ordered.flatMap(item => {
        const parentId = parent(item);
        if (wrappers.has(parentId)) return [];
        return isWrapper(item) ? [item, ...ordered.filter(child => parent(child) === item.runId)] : [item];
    }).filter(item => !needsAttention || ["waiting", "failed"].includes(phaseFor(item)));
}

export function renderRosterRow(item, selected, width, theme, roleColor) {
    const role = roleFor(item);
    const phase = phaseFor(item);
    const [glyph, tone] = states[phase] ?? ["·", "muted"];
    const branch = item.control?.parentWorkflowRunId || item.run?.parentWorkflowRunId;
    const marker = selected ? theme.fg("accent", "›") : branch ? theme.fg("borderMuted", "└") : " ";
    const badge = theme.fg(isWrapper(item) ? "muted" : roleColor(role), theme.bold(truncateToWidth(role, Math.max(1, width - 5))));
    const task = taskFor(item) || (isWrapper(item) ? "Workflow" : item.runId.slice(0, 8));
    return truncateToWidth(`${marker} ${theme.fg(tone, glyph)} ${badge} ${theme.fg("dim", "·")} ${selected ? theme.bold(task) : task}`, width);
}

export function createFleetTimeline(pi, open) {
    const observed = new Map();
    let owner;
    let reviewed = new Set();
    pi.registerEntryRenderer(ENTRY, (entry, _options, theme) => {
        const data = entry.data;
        if (!data || !Object.hasOwn(states, data.phase) || typeof data.key !== "string") return undefined;
        const [glyph, tone, , verb] = states[data.phase];
        const title = data.resumed ? "Resumed" : verb;
        const detail = data.note ? ` · ${oneLine(data.note)}` : "";
        const component = new Text(` ${theme.fg(tone, glyph)} ${theme.bold(title)} ${oneLine(data.role)} · ${oneLine(data.task)}${detail}`, 0, 0);
        component.handleMouse = (event) => {
            if (event.type !== "click" || event.button !== "left" || event.shift || event.ctrl || event.alt) return;
            void open(data.key);
            return { handled: true };
        };
        return component;
    });
    return (ctx, items, state) => {
        const session = ctx.sessionManager.getSessionId();
        const first = owner !== session;
        if (first) {
            owner = session;
            observed.clear();
            reviewed = new Set();
            state.fleetReviewed = reviewed;
            for (const entry of ctx.sessionManager.getBranch()) {
                if (entry.type === "custom" && entry.customType === ENTRY && entry.data?.key) observed.set(entry.data.key, entry.data.phase);
            }
        }
        for (const item of items) {
            if (item.kind === "external" || isWrapper(item)) continue;
            const phase = phaseFor(item);
            if (!phase) continue;
            const key = stableKey(item);
            const before = observed.get(key);
            if (before === phase) continue;
            observed.set(key, phase);
            if (phase === "failed") reviewed.delete(key);
            if (first && !before && ["done", "failed", "stopped"].includes(phase)) continue;
            if (phase === "running" && before === "queued") continue;
            const note = item.question?.message ?? (phase === "failed" ? item.child?.error ?? item.step?.error : undefined);
            pi.appendEntry(ENTRY, { key, phase, role: roleFor(item), task: (taskFor(item) || item.runId.slice(0, 8)).slice(0, 120),
                ...(before === "waiting" && phase === "running" ? { resumed: true } : {}),
                ...(note ? { note: oneLine(note).slice(0, 140) } : {}) });
        }
        state.fleetDisplayItems = items;
    };
}
