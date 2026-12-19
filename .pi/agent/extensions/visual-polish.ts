import { createLiveWorkPanel } from "../lib/visual-polish/live-work.ts";
import { publishQuotaSnapshot } from "../lib/visual-polish/workbench-quota.ts";
import { UI_COLORS } from "../lib/visual-polish/colors.ts";
import { basename } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { CompactionSummaryMessageComponent, SkillInvocationMessageComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import {
  readAppearanceSync,
  updateAppearanceSync,
} from "../lib/config/appearance.ts";
import { EVENTS } from "../lib/contracts/events.ts";
import { compactPath } from "../lib/visual-polish/code-rendering.ts";
import {
  fitFooterLine,
  footerLayout,
  footerIndicators,
} from "../lib/visual-polish/footer.ts";
import {
  ProviderUsageTracker,
  QUOTA_STATUS_KEY,
  TOKEN_STATUS_KEY,
  summarizeProviderUsage,
  providerQuotaWindows,
} from "../lib/visual-polish/provider-usage.ts";
import {
  contextPressureToken,
  usagePercentLabel,
} from "../lib/visual-polish/usage-colors.ts";
import {
  activityMessage,
  ActivitySummary,
} from "../lib/visual-polish/activity.ts";
import {
  installMarkdownLineNumbers,
  installUserMessageFrames,
  installSkillCards,
  installCompactionCards,
  answerSeparators,
  DiagnosticNotices,
} from "../lib/visual-polish/transcript.ts";
import {
  installQueuedMessageColors,
  installScrollToEndPill,
} from "../lib/visual-polish/ui-hooks.ts";
import {
  registerToolPresentation,
  renderLspDiagnosticNotice,
  EmptyComponent,
} from "../lib/visual-polish/tools.ts";
import { ReasoningDisplayController } from "../lib/visual-polish/reasoning-display.ts";
import { installReasoningPresentation } from "../lib/visual-polish/reasoning.ts";
import { installWorkflowSourcePresentation } from "../lib/visual-polish/workflow-source.ts";
import { registerSubagentNotices } from "../lib/visual-polish/subagent-notices.ts";

// Compatibility facade for existing local imports; implementation lives by concern.
export { DEFAULT_APPEARANCE } from "../lib/config/appearance.ts";
export type { AppearanceConfig } from "../lib/config/appearance.ts";
export * from "../lib/visual-polish/code-rendering.ts";
export * from "../lib/visual-polish/tools.ts";
export * from "../lib/visual-polish/footer.ts";
export * from "../lib/visual-polish/ui-hooks.ts";
export { activityMessage } from "../lib/visual-polish/activity.ts";
export { installMarkdownLineNumbers } from "../lib/visual-polish/transcript.ts";

const SIDEBAR_MIN_WIDTH = 121;

function formatContext(ctx: any): string {
  const usage = ctx.getContextUsage?.();
  return typeof usage?.percent === "number" && Number.isFinite(usage.percent)
    ? `${usagePercentLabel(usage.percent, "context")} ctx`
    : "ctx —";
}

function formatCwd(cwd: string): string {
  const compact = compactPath(cwd);
  const parent = compact.slice(0, compact.lastIndexOf("/"));
  return parent === "~" ? compact : basename(compact) || compact;
}

function sidebarVisible(
  columns: number,
  mode: "auto" | "show" | "hide",
): boolean {
  if (mode === "show") return true;
  if (mode === "hide") return false;
  return columns >= SIDEBAR_MIN_WIDTH;
}

export default function visualPolish(pi: any): void {
  const liveWork = createLiveWorkPanel(pi);
  let config = readAppearanceSync();
  let activeCtx: any = null;
  let activityTimer: ReturnType<typeof setInterval> | null = null;
  let activityStartedAt = 0;
  let lastUpdateAt = 0;
  let phase: "Reasoning" | "Streaming" = "Reasoning";
  let sidebarMode: "auto" | "show" | "hide" = "auto";
  let readOnly = false;
  let autoApproveEnabled = false;
  let controlHint: "interrupt-confirm" | "exit-confirm" | null = null;
  let footerTui: any = null;
  let unsubscribeSidebar: (() => void) | null = null;
  let restoreMarkdownLineNumbers: (() => void) | null = null;
  let restoreQueuedMessageColors: (() => void) | null = null;
  let restoreUserFrames: (() => void) | null = null;
  let restoreSkillCards: (() => void) | null = null;
  let restoreCompactionCards: (() => void) | null = null;
  let restoreReasoning: (() => void) | null = null;
  let restoreWorkflowSource: (() => void) | null = null;
  const reasoning = new ReasoningDisplayController({
    onChange(next) {
      config = next;
      // Supported refresh path: rebuild live and historical assistant views,
      // including when the responsive footer is disabled.
      activeCtx?.ui?.setHiddenThinkingLabel?.("Reasoning");
      footerTui?.requestRender?.();
      pi.events?.emit?.(EVENTS.reasoningDisplay, { mode: reasoning.getMode() });
    },
  });
  const activity = new ActivitySummary();
  const separators = answerSeparators();
  const diagnosticNotices = new DiagnosticNotices();
  const installFrames = (ctx: any) => {
    restoreUserFrames?.();
    restoreUserFrames = installUserMessageFrames(
      UserMessageComponent,
      () => ctx.ui.theme,
    );
  };
  const restoreBranch = (ctx: any) => {
    const branch = ctx.sessionManager?.getBranch?.() ?? [];
    separators.restore(branch);
    diagnosticNotices.restore(branch);
  };
  pi.registerMarkdownTransformer?.(separators.transform, {
    messageTypes: ["assistant"],
  });

  let installedSpinner: { ui: any; frames: string[] } | undefined;

  const stopActivity = () => {
    if (activityTimer) clearInterval(activityTimer);
    activityTimer = null;
    installedSpinner = undefined;
    activeCtx?.ui?.setWorkingMessage?.();
  };

  const updateActivity = () => {
    if (!activeCtx || !config.activityIndicator || activityStartedAt === 0)
      return;
    const now = Date.now();
    const quietSeconds = Math.floor((now - lastUpdateAt) / 1000);
    const elapsedSeconds = Math.floor((now - activityStartedAt) / 1000);
    const level = pi.getThinkingLevel?.() ?? "medium";
    const state = activity.running
      ? "active"
      : quietSeconds >= 30
        ? "stalled"
        : quietSeconds >= 10
          ? "waiting"
          : "active";
    const token =
      state === "stalled"
        ? "error"
        : state === "waiting"
          ? "warning"
          : "accent";
    const frames = ["", "", "", "", "", ""].map((frame) =>
      activeCtx.ui.theme.fg(token, frame),
    );
    // Pi restarts the spinner at frame zero whenever the indicator is set.
    // Updating the elapsed time or streaming label must not reset it.
    if (installedSpinner?.ui !== activeCtx.ui || !installedSpinner?.frames.every((frame, i) => frame === frames[i])) {
      activeCtx.ui.setWorkingIndicator({ frames, intervalMs: 120 });
      installedSpinner = { ui: activeCtx.ui, frames };
    }
    const label =
      state === "stalled"
        ? "Possible stall"
        : state === "waiting"
          ? "Waiting"
          : phase;
    activeCtx.ui.setWorkingMessage(
      activityMessage(
        activeCtx.ui.theme,
        activity.phase(label),
        level,
        elapsedSeconds,
        controlHint === "interrupt-confirm",
        activity.counts().join(" · "),
      ),
    );
  };

  const applyThinkingLabel = (ctx: any) => {
    if (!config.activityIndicator) {
      ctx.ui.setHiddenThinkingLabel("Reasoning");
      ctx.ui.setWorkingIndicator();
      installedSpinner = undefined;
      return;
    }
    ctx.ui.setHiddenThinkingLabel("Reasoning");
  };

  const installFooter = (ctx: any) => {
    if (!config.responsiveFooter) {
      ctx.ui.setFooter(undefined);
      return;
    }
    ctx.ui.setFooter((tui: any, theme: any, footerData: any) => {
      const unsubscribeBranch = footerData.onBranchChange(() =>
        tui.requestRender(),
      );
      const restoreScrollToEndPill = installScrollToEndPill(
        tui,
        () => ctx.ui.theme,
      );
      footerTui = tui;
      const quotaTracker = new ProviderUsageTracker();
      const tokenTracker = new ProviderUsageTracker();
      let lastQuotaKey: string | undefined;
      let lastUsageKey: string | undefined;
      let usageRevision = 0;
      let disposed = false;
      return {
        dispose() {
          disposed = true;
          usageRevision += 1;
          unsubscribeBranch();
          restoreScrollToEndPill();
          if (footerTui === tui) footerTui = null;
        },
        invalidate() {},
        render(width: number): string[] {
          const rawWidth = process.stdout.columns ?? width;
          const sidebarIsVisible = sidebarVisible(rawWidth, sidebarMode);
          const compact = rawWidth < SIDEBAR_MIN_WIDTH;
          const branch = footerData.getGitBranch?.();
          const provider = ctx.model?.provider ?? "no-provider";
          const model = ctx.model?.id ?? "no-model";
          const allStatuses: Map<string, string> =
            footerData.getExtensionStatuses?.() ?? new Map();
          const rawQuota = allStatuses.get(QUOTA_STATUS_KEY) ?? "";
          const rawTokens = allStatuses.get(TOKEN_STATUS_KEY) ?? "";
          const attributedQuota = quotaTracker.read(provider, rawQuota);
          const attributedTokens = tokenTracker.read(provider, rawTokens);
          const quota = summarizeProviderUsage(
            attributedQuota,
            provider,
            model,
          );
          const details = [
            ...quota.details,
            ...(attributedTokens
              ? [stripTerminalSequences(attributedTokens)]
              : []),
          ];
          const windows = providerQuotaWindows(
            attributedQuota,
            provider,
            model,
          );
          const quotaKey = JSON.stringify([provider, model, attributedQuota]);
          if (quotaKey !== lastQuotaKey) {
            lastQuotaKey = quotaKey;
            if (attributedQuota) void publishQuotaSnapshot(provider, model, windows);
          }
          const observedStatuses = Object.fromEntries(
            [...allStatuses].filter(([key]) => key === "session-search"),
          );
          const usageKey = JSON.stringify([
            provider,
            model,
            details,
            windows,
            quota.usingCredits,
            observedStatuses,
          ]);
          if (usageKey !== lastUsageKey) {
            lastUsageKey = usageKey;
            const revision = ++usageRevision;
            // Publish after this render, not recursively during layout. A late
            // render from an old footer must not overwrite a replacement.
            queueMicrotask(() => {
              if (!disposed && revision === usageRevision) {
                pi.events?.emit?.(EVENTS.providerUsage, {
                  provider,
                  model,
                  details,
                  windows,
                  ...(quota.usingCredits ? { usingCredits: true } : {}),
                });
                pi.events?.emit?.(EVENTS.footerStatus, {
                  statuses: observedStatuses,
                });
              }
            });
          }
          const extensionStatuses = [...allStatuses.entries()]
            .filter(
              ([key, status]) =>
                key !== QUOTA_STATUS_KEY &&
                key !== TOKEN_STATUS_KEY &&
                key !== "context-pruning" &&
                key !== "session-search" &&
                status &&
                key !== "auto-approve" &&
                key !== "read-only",
            )
            .map(([, status]) => status);
          const statuses = extensionStatuses.join(
            theme.fg(UI_COLORS.subtle, " · "),
          );
          const controlIndicator =
            controlHint === "exit-confirm"
              ? theme.fg(UI_COLORS.error, "ctrl+c again to exit")
              : "";
          const thinking = pi.getThinkingLevel?.() ?? "off";
          const location = `${theme.fg(UI_COLORS.primary, formatCwd(ctx.cwd))}${branch ? theme.fg(UI_COLORS.muted, ` (${branch})`) : ""}`;
          const context = formatContext(ctx);
          const contextToken = contextPressureToken(
            ctx.getContextUsage?.()?.percent,
          );
          const layout = footerLayout(theme, {
            compact,
            sidebarVisible: sidebarIsVisible,
            indicators: footerIndicators(theme, readOnly, autoApproveEnabled),
            location,
            statuses,
            controlIndicator,
            context,
            contextToken,
            quota: quota.summary,
            quotaToken: quota.token,
            usingCredits: quota.usingCredits,
            provider,
            model,
            thinking,
          });
          return [fitFooterLine(layout.left, layout.right, width)];
        },
      };
    });
  };

  pi.events?.on?.(EVENTS.readOnly, (event: any) => {
    readOnly = event?.enabled === true;
    footerTui?.requestRender?.();
  });

  pi.events?.on?.(EVENTS.autoApprove, (event: any) => {
    autoApproveEnabled = event?.enabled === true;
    footerTui?.requestRender?.();
  });

  pi.events?.on?.(EVENTS.editorControlHint, (event: any) => {
    controlHint =
      event?.kind === "interrupt-confirm" || event?.kind === "exit-confirm"
        ? event.kind
        : null;
    updateActivity();
    footerTui?.requestRender?.();
  });

  const changeReasoning = (args: string, ctx: any, notify = true) => {
    if (ctx?.mode !== "tui") return reasoning.getMode();
    activeCtx = ctx;
    const choice = args.trim().toLowerCase();
    if (choice && !["toggle", "full", "minimized"].includes(choice)) {
      ctx.ui.notify("Use /reasoning-display [full|minimized|toggle]", "error");
      return reasoning.getMode();
    }
    try {
      const mode =
        choice === "full" || choice === "minimized"
          ? reasoning.setMode(choice)
          : reasoning.toggle();
      if (notify) ctx.ui.notify(`Reasoning display: ${mode}`, "info");
      return mode;
    } catch (error) {
      ctx.ui.notify(
        `Could not update reasoning display: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return reasoning.getMode();
    }
  };
  pi.events?.on?.(EVENTS.reasoningDisplayToggle, (event: any) =>
    changeReasoning("toggle", event?.ctx ?? activeCtx),
  );
  pi.registerCommand("reasoning-display", {
    description: "Toggle reasoning display: full / minimized (display only)",
    handler: (args: string, ctx: any) => changeReasoning(args, ctx),
  });

  registerToolPresentation(pi);
  if (pi.registerMessageRenderer) registerSubagentNotices(pi);

  pi.registerMessageRenderer?.(
    "pi-lsp-diagnostics",
    (message: any, options: any, theme: any) =>
      diagnosticNotices.isDuplicate(message)
        ? new EmptyComponent()
        : renderLspDiagnosticNotice(message, options, theme),
  );

  pi.on("message_end", (event: any) => {
    separators.observe(event.message);
    diagnosticNotices.observe(event.message);
  });
  pi.on("session_tree", (_event: any, ctx: any) => {
    restoreBranch(ctx);
    activity.reset();
    if (ctx.mode === "tui") installFrames(ctx);
  });
  pi.on("session_compact", (_event: any, ctx: any) => {
    restoreBranch(ctx);
    if (ctx.mode === "tui") installFrames(ctx);
  });
  pi.on("tool_execution_start", (event: any) => {
    activity.start(event);
    lastUpdateAt = Date.now();
    updateActivity();
  });
  pi.on("tool_execution_end", (event: any) => {
    activity.end(event);
    lastUpdateAt = Date.now();
    updateActivity();
  });

  pi.on("session_start", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    activeCtx = ctx;
    restoreMarkdownLineNumbers?.();
    restoreMarkdownLineNumbers = installMarkdownLineNumbers(() => ctx.ui.theme);
    installFrames(ctx);
    restoreSkillCards?.();
    restoreSkillCards = installSkillCards(SkillInvocationMessageComponent, () => ctx.ui.theme);
    restoreCompactionCards?.();
    restoreCompactionCards = installCompactionCards(CompactionSummaryMessageComponent, () => ctx.ui.theme);
    restoreWorkflowSource?.();
    restoreReasoning?.();
    restoreReasoning = installReasoningPresentation({
      getTheme: () => ctx.ui.theme,
      getMode: () => reasoning.getMode(),
      setMode: (mode) => changeReasoning(mode, ctx, false),
      toggleMode: () => changeReasoning("toggle", ctx, false),
      onUnsupported: () =>
        ctx.ui.notify(
          "Reasoning renderer is incompatible with this Pi version",
          "warning",
        ),
    });
    restoreWorkflowSource = installWorkflowSourcePresentation(() => ctx.ui.theme);
    restoreBranch(ctx);
    restoreQueuedMessageColors?.();
    restoreQueuedMessageColors = installQueuedMessageColors(() => ctx.ui.theme);
    applyThinkingLabel(ctx);
    installFooter(ctx);
    liveWork.start(ctx);
    unsubscribeSidebar?.();
    unsubscribeSidebar =
      pi.events?.on?.(EVENTS.sidebarMode, (event: any) => {
        if (
          event?.mode === "auto" ||
          event?.mode === "show" ||
          event?.mode === "hide"
        )
          sidebarMode = event.mode;
      }) ?? null;
  });

  pi.on("agent_start", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui" || !config.activityIndicator) return;
    activeCtx = ctx;
    activityStartedAt = Date.now();
    controlHint = null;
    lastUpdateAt = activityStartedAt;
    phase = "Reasoning";
    activity.reset();
    if (activityTimer) clearInterval(activityTimer);
    activityTimer = setInterval(updateActivity, 1000);
    updateActivity();
  });

  pi.on("message_update", (event: any) => {
    if (!activityStartedAt) return;
    lastUpdateAt = Date.now();
    const type = String(event?.assistantMessageEvent?.type ?? "").toLowerCase();
    if (type.includes("text")) phase = "Streaming";
    else if (type.includes("think") || type.includes("reason"))
      phase = "Reasoning";
    updateActivity();
  });

  pi.on("thinking_level_select", (_event: any, ctx: any) => {
    if (ctx?.mode !== "tui") return;
    activeCtx = ctx;
    applyThinkingLabel(ctx);
    updateActivity();
  });

  pi.on("agent_settled", () => {
    stopActivity();
    activityStartedAt = 0;
    activity.reset();
    controlHint = null;
    footerTui?.requestRender?.();
  });

  pi.on("session_shutdown", () => {
    liveWork.stop();
    stopActivity();
    unsubscribeSidebar?.();
    unsubscribeSidebar = null;
    restoreMarkdownLineNumbers?.();
    restoreMarkdownLineNumbers = null;
    restoreQueuedMessageColors?.();
    restoreQueuedMessageColors = null;
    restoreWorkflowSource?.();
    restoreWorkflowSource = null;
    restoreReasoning?.();
    restoreReasoning = null;
    restoreUserFrames?.();
    restoreUserFrames = null;
    restoreSkillCards?.();
    restoreSkillCards = null;
    restoreCompactionCards?.();
    restoreCompactionCards = null;
    activity.reset();
    footerTui = null;
    activeCtx = null;
  });

  pi.registerCommand("appearance", {
    description: "Configure activity indicator and footer",
    handler: async (_args: string, ctx: any) => {
      while (true) {
        const selected = await ctx.ui.select("Appearance", [
          `Activity indicator: ${config.activityIndicator ? "on" : "off"}`,
          `Responsive footer: ${config.responsiveFooter ? "on" : "off"}`,
          "Close",
        ]);
        if (!selected || selected === "Close") return;
        if (selected.startsWith("Activity indicator"))
          config.activityIndicator = !config.activityIndicator;
        if (selected.startsWith("Responsive footer"))
          config.responsiveFooter = !config.responsiveFooter;
        config = updateAppearanceSync((current) => ({
          ...current,
          compactTools: config.compactTools,
          activityIndicator: config.activityIndicator,
          responsiveFooter: config.responsiveFooter,
        }));
        if (!config.activityIndicator) stopActivity();
        applyThinkingLabel(ctx);
        installFooter(ctx);
        ctx.ui.notify("Appearance updated", "info");
      }
    },
  });
}
