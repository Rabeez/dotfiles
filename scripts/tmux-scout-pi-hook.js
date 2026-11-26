#!/usr/bin/env node

const path = require("node:path");
const os = require("node:os");

const scoutDir = process.env.TMUX_SCOUT_DIR || path.join(
  os.homedir(),
  "dotfiles/.config/tmux/plugins/tmux-scout",
);
const {
  createHookContext,
  liveSessionState,
  readStdin,
} = require(path.join(scoutDir, "scripts/lib/hook-adapter"));
const { AGENT_EVENTS } = require(path.join(scoutDir, "scripts/lib/agent-events"));

const hookContext = createHookContext({
  agentType: "pi",
  defaultStateSource: "pi-hooks",
  lifecycleForce: true,
});

function baseUpdates(data, now) {
  return hookContext.baseUpdates(data, now);
}

function lifecycle(data, now, type, details, updates = {}) {
  return hookContext.updateSession(data.session_id, Object.assign(
    baseUpdates(data, now),
    updates,
    {
      lastEvent: {
        type,
        timestamp: now,
        details,
        rawEventName: data.hook_event_name,
      },
    },
  ));
}

function resolvePending(data, now) {
  const session = hookContext.readSession(data.session_id);
  const pending = session?.pendingInteraction;
  if (!pending) return;
  const type = pending.type === "question"
    ? AGENT_EVENTS.QUESTION_ANSWERED
    : AGENT_EVENTS.PERMISSION_RESOLVED;
  lifecycle(data, now, type, pending.details || pending.reason, {
    status: "working",
    needsAttention: null,
    pendingToolUse: null,
  });
}

function handlePayload(data) {
  if (!data || typeof data !== "object" || !data.session_id) return;
  const now = Date.now();
  const eventName = data.hook_event_name;

  if (eventName === "SessionStart") {
    return lifecycle(data, now, AGENT_EVENTS.SESSION_START, eventName, liveSessionState({
      status: "working",
      startedAt: now,
      sessionTitle: data.session_title || path.basename(data.cwd || "") || "pi session",
      pendingToolUse: null,
      activeTool: null,
    }));
  }
  if (eventName === "SessionInfoChanged") {
    return hookContext.updateSession(data.session_id, Object.assign(baseUpdates(data, now), {
      sessionTitle: data.session_title || undefined,
    }));
  }
  if (eventName === "UserPromptSubmit") {
    resolvePending(data, now);
    const prompt = String(data.prompt || "").replace(/[\r\n\t]+/g, " ").trim();
    return lifecycle(data, now, AGENT_EVENTS.PROMPT_SUBMIT, prompt.slice(0, 100), liveSessionState({
      status: "working",
      sessionTitle: data.session_title || prompt.slice(0, 100) || undefined,
      lastUserPrompt: prompt || undefined,
      pendingToolUse: null,
      activeTool: null,
    }));
  }
  if (eventName === "PreToolUse") {
    const toolName = data.tool_name || "unknown";
    return lifecycle(data, now, AGENT_EVENTS.TOOL_USE, toolName, liveSessionState({
      status: "working",
      needsAttention: null,
      pendingToolUse: { tool: toolName, details: toolName, timestamp: now },
      activeTool: toolName,
    }));
  }
  if (eventName === "PostToolUse") {
    resolvePending(data, now);
    return lifecycle(data, now, AGENT_EVENTS.POST_TOOL_USE, data.tool_name, liveSessionState({
      status: "working",
      needsAttention: null,
      pendingToolUse: null,
      activeTool: null,
    }));
  }
  if (eventName === "QuestionAsked") {
    const question = data.question_text || "Pi is asking for input";
    return lifecycle(data, now, AGENT_EVENTS.QUESTION_ASKED, question, liveSessionState({
      status: "working",
      needsAttention: "waiting for answer",
      pendingToolUse: { tool: "question", details: question, timestamp: now },
      activeTool: undefined,
    }));
  }
  if (eventName === "Stop") {
    resolvePending(data, now);
    return lifecycle(data, now, AGENT_EVENTS.STOP, "stop", {
      status: "completed",
      needsAttention: null,
      pendingToolUse: null,
      activeTool: null,
      lastAssistantMessage: data.last_assistant_message,
    });
  }
  if (eventName === "SessionEnd") {
    resolvePending(data, now);
    return lifecycle(data, now, AGENT_EVENTS.SESSION_END, "session ended", {
      status: "completed",
      needsAttention: null,
      pendingToolUse: null,
      activeTool: null,
      endedAt: now,
    });
  }
}

async function main() {
  const input = await readStdin();
  if (!input.trim()) return;
  let data;
  try {
    data = JSON.parse(input);
  } catch {
    return;
  }
  handlePayload(data);
  await hookContext.flush();
}

module.exports = { handlePayload };

if (require.main === module) {
  main().catch(() => process.exit(0));
}
