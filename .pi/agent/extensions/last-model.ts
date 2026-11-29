import {
  getAgentDir,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

interface ModelRef {
  provider: string;
  id: string;
}

interface ModelSettings {
  getGlobalSettings(): unknown;
  setDefaultModelAndProvider(provider: string, modelId: string): void;
  flush(): Promise<void>;
  drainErrors(): Array<{ error?: unknown; message?: string }>;
}

type SettingsFactory = (cwd: string) => ModelSettings;

const createSettings: SettingsFactory = (cwd) => SettingsManager.create(cwd, getAgentDir());

export function hasExplicitModel(argv: string[]): boolean {
  return argv.includes("--model");
}

export function isSubagentChild(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PI_SUBAGENT_CHILD === "1";
}

export async function persistGlobalModel(settings: ModelSettings, model: ModelRef): Promise<void> {
  settings.setDefaultModelAndProvider(model.provider, model.id);
  await settings.flush();
  const errors = settings.drainErrors();
  if (errors.length > 0) {
    const detail = errors[0]?.message ?? String(errors[0]?.error ?? "unknown settings error");
    throw new Error(detail);
  }
}

export async function restoreGlobalModel(
  pi: any,
  ctx: any,
  settings: ModelSettings,
  preserveCurrent: boolean,
  isCurrent: () => boolean = () => true,
): Promise<"current" | "missing" | "restored" | "unavailable"> {
  const current = ctx.model as ModelRef | undefined;
  if (preserveCurrent) {
    if (current) await persistGlobalModel(settings, current);
    return "current";
  }

  const global = settings.getGlobalSettings() as { defaultProvider?: string; defaultModel?: string };
  if (!global.defaultProvider || !global.defaultModel) {
    if (current) await persistGlobalModel(settings, current);
    return "missing";
  }
  if (current?.provider === global.defaultProvider && current.id === global.defaultModel) return "current";

  const model = ctx.modelRegistry.find(global.defaultProvider, global.defaultModel);
  if (!model) return "unavailable";
  await Promise.resolve();
  if (!isCurrent()) return "current";
  return await pi.setModel(model) ? "restored" : "unavailable";
}

export function installLastModel(
  pi: any,
  settingsFactory: SettingsFactory = createSettings,
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (isSubagentChild(env)) return;

  const explicitModel = hasExplicitModel(argv);
  let generation = 0;

  pi.on("session_start", async (event: any, ctx: any) => {
    const activeGeneration = ++generation;
    try {
      const result = await restoreGlobalModel(
        pi,
        ctx,
        settingsFactory(ctx.cwd),
        event?.reason === "startup" && explicitModel,
        () => activeGeneration === generation,
      );
      if (activeGeneration !== generation) return;
      if (result === "unavailable") {
        ctx.ui?.notify?.("The globally selected model is unavailable; keeping the current model", "warning");
      }
    } catch (error) {
      if (activeGeneration !== generation) return;
      ctx.ui?.notify?.(`Could not restore the globally selected model: ${error instanceof Error ? error.message : String(error)}`, "warning");
    }
  });

  pi.on("model_select", async (event: any, ctx: any) => {
    if (event.source === "restore") return;
    try {
      await persistGlobalModel(settingsFactory(ctx.cwd), event.model);
    } catch (error) {
      ctx.ui?.notify?.(`Could not save the globally selected model: ${error instanceof Error ? error.message : String(error)}`, "warning");
    }
  });

  pi.on("session_shutdown", () => { generation += 1; });
}

export default installLastModel;
