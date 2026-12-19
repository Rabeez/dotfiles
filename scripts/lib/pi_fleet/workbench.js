import { Text, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { safeTerminalText } from "../shared/display-text.js";
import { waitToolName } from "../shared/wait-tool-name.js";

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

export function fleetSource(item) {
    if (item.kind === "external") return oneLine(item.run.source) || "External";
    if (isWrapper(item)) return "Workflow";
    if (item.step?.runner?.type === "external-cli") return "CLI";
    if (item.kind === "async") return item.run.parentWorkflowRunId ? "Workflow child" : "Async";
    return item.state === "detached" ? "Detached" : "Foreground";
}

export function renderRosterRow(item, selected, width, theme, roleColor) {
    const role = roleFor(item);
    const phase = phaseFor(item);
    const [glyph, tone] = states[phase] ?? ["·", "muted"];
    const branch = item.control?.parentWorkflowRunId || item.run?.parentWorkflowRunId;
    const marker = selected ? theme.fg("accent", "›") : branch ? theme.fg("borderMuted", "└") : " ";
    const badge = theme.fg(isWrapper(item) ? "muted" : roleColor(role), theme.bold(truncateToWidth(role, Math.max(1, Math.floor(width / 3)), "…")));
    const task = item.question ? oneLine(item.question.message) : taskFor(item);
    const activity = phase === "running" ? liveAgentStatus(item, phase) : undefined;
    const source = fleetSource(item);
    const detail = [task && task !== role ? task : activity && activity !== "Working" ? activity : `#${item.runId.slice(-7)}`, source].filter(Boolean);
    return truncateToWidth(`${marker} ${theme.fg(tone, glyph)} ${badge} ${theme.fg("dim", "·")} ${selected ? theme.bold(detail[0]) : detail[0]} ${theme.fg("dim", `· ${source}`)}`, width, "…");
}

const RECENT_RESULT_MS = 12_000;

function waitPreview(content) {
    const lines = content.filter(part => part.type === "text").flatMap(part => safeTerminalText(String(part.text ?? "")).split(/\r?\n/u));
    const first = lines[0] ?? "";
    if (/^Waiting .* for \d+ async run\(s\) and \d+ provider item\(s\)\./u.test(first)) {
        // The formatted run list following the headline is backend status, not preview content.
        const [progress, ...activity] = first.split(" · ");
        return { activity: progress.slice(progress.indexOf(" for ") + 5, -1),
            preview: activity.filter(line => !/^(?:run[_-]|async[_-])\S+: /u.test(line)).slice(0, 12).map(line => `- ${line}`) };
    }
    const detached = first.startsWith("Waiting for detached foreground run ");
    return { preview: (detached ? lines.slice(1).map(line => line.trim().replace(/ · activity \S+(?:\s+\S+)? ago$/u, "")) : lines)
        .slice(0, 32).map(line => line.slice(0, 400)) };
}

function watchedActivity(items, runId) {
    if (!runId) return [];
    const exact = items.filter(item => !isWrapper(item) && item.runId === runId);
    const prefixes = exact.length ? [] : [...new Set(items.filter(item => item.runId.startsWith(runId)).map(item => item.runId))];
    return exact.length ? exact : prefixes.length === 1 ? items.filter(item => !isWrapper(item) && item.runId === prefixes[0]) : [];
}

function watcherActivity(row, items, runId) {
    const targets = watchedActivity(items, runId);
    const updates = targets.flatMap(item => {
        const phase = phaseFor(item);
        return phase ? [{ label: roleFor(item), status: liveAgentStatus(item, phase), task: taskFor(item) }] : [];
    });
    if (!updates.length) return row;
    const preview = updates.slice(0, 12).flatMap(({ label, status, task }) => [
        `**${label}** — ${status}`, ...(task && task !== label ? ["", task] : []), "",
    ]);
    const [first] = updates;
    return { ...row, activity: row.activity ?? first.status, ...(row.preview?.some(line => line.trim()) ? {} : { preview }) };
}
const ACTIVE_PHASES = ["running", "queued", "waiting"];

function liveAgentStatus(item, phase) {
    if (phase === "waiting" && item.question) return `Needs input: ${oneLine(item.question.message)}`;
    if (phase !== "running") return states[phase][2];
    const live = item.activeChild ?? item.step ?? item.control ?? item.run;
    const tool = oneLine(live.currentTool ?? item.control?.currentTool);
    const path = oneLine(live.currentPath).split(/[\\/]/u).at(-1);
    if (tool) return `${tool}${path ? ` ${path}` : ""}`;
    if (item.state === "detached") return "Working detached";
    if (live.activityState === "active_long_running") return "Still working";
    return "Working";
}

export function chatAgentRows(items, reviewed = new Set(), now = Date.now()) {
    return items.flatMap(item => {
        const phase = phaseFor(item);
        if (!phase || item.kind === "external" || isWrapper(item)) return [];
        const id = stableKey(item);
        const visible = ACTIVE_PHASES.includes(phase) || (phase === "failed" ? !reviewed.has(id)
            : Number.isFinite(item.updatedAt) && now - item.updatedAt < RECENT_RESULT_MS);
        if (!visible) return [];
        return [{ id, label: roleFor(item), task: taskFor(item), phase, status: liveAgentStatus(item, phase) }];
    }).sort((left, right) => Number(ACTIVE_PHASES.includes(right.phase)) - Number(ACTIVE_PHASES.includes(left.phase)));
}

export function createChatFleetPresenter(pi, state, openAgent, config) {
    const polls = new Map();
    const defaultTimeoutMs = config.defaultTimeoutMs ?? 30 * 60 * 1000;
    pi.on("tool_execution_start", (event, ctx) => {
        if (ctx.mode !== "tui" || !config.enabled || event.toolName !== waitToolName() || event.args?.nonBlocking) return;
        const startedAt = Date.now();
        const timeoutMs = event.args?.timeoutMs > 0 ? event.args.timeoutMs : defaultTimeoutMs;
        polls.set(event.toolCallId, {
            sessionId: ctx.sessionManager.getSessionId(),
            runId: typeof event.args?.id === "string" ? event.args.id : undefined,
            row: { id: `poll:${event.toolCallId}`, kind: "poll", startedAt, deadlineAt: startedAt + timeoutMs,
                label: oneLine(event.args?.id) || (event.args?.all ? "All active work" : "Next completion") },
        });
    });
    pi.on("tool_execution_update", (event) => {
        const poll = polls.get(event.toolCallId);
        if (!poll) return;
        poll.row = { ...poll.row, ...waitPreview(event.partialResult?.content ?? []) };
    });
    pi.on("tool_execution_end", (event) => { polls.delete(event.toolCallId); });
    pi.on("agent_settled", () => polls.clear());
    pi.on("session_shutdown", () => polls.clear());
    return (ctx) => {
        const sessionId = ctx.sessionManager.getSessionId();
        const items = state.widgetsSuspended ? [] : state.fleetDisplayItems ?? [];
        const watchers = [...(state.waitSubscriptions?.values() ?? [])]
            .filter(record => record.sessionId === state.currentSessionId)
            .sort((left, right) => left.createdAt - right.createdAt)
            .map(record => watcherActivity({ id: `watch:${record.token}`, kind: "watch", label: oneLine(record.requestedId),
                target: `${record.targetKind} run ${oneLine(record.runId)}`, startedAt: record.createdAt, deadlineAt: record.expiresAt }, items, record.runId));
        const snapshot = {
            sessionId,
            agents: chatAgentRows(items, state.fleetReviewed),
            watchers: [...watchers, ...[...polls.values()].filter(poll => poll.sessionId === sessionId).map(poll => watcherActivity(poll.row, items, poll.runId))],
            openAgent,
            handled: false,
        };
        pi.events.emit("local-live-work/snapshot/v1", snapshot);
        return snapshot.handled;
    };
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
