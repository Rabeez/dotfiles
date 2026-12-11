import type { PaletteItem } from "./catalog.ts";

interface FavoriteModelDefinition {
  provider: string;
  modelId: string;
  modelLabel: string;
  providerLabel: string;
}

export interface FavoriteModelChoice extends FavoriteModelDefinition {
  model: any | undefined;
  current: boolean;
}

type PaletteSelector = (
  ctx: any,
  items: PaletteItem[],
  title?: string,
) => Promise<PaletteItem | undefined>;

export const FAVORITE_MODELS: FavoriteModelDefinition[] = [
  {
    provider: "opencode",
    modelId: "big-pickle",
    modelLabel: "Big Pickle",
    providerLabel: "OpenCode",
  },
  {
    provider: "openai-codex",
    modelId: "gpt-6.2-sol",
    providerLabel: "OpenAI Codex",
    modelLabel: "GPT-6.2 Sol",
  },
  {
    provider: "openai-codex",
    modelId: "gpt-6.1-sol",
    modelLabel: "GPT-6.1 Sol",
    providerLabel: "OpenAI Codex",
  },
];

export function favoriteModelLabel(favorite: FavoriteModelDefinition): string {
  return `${favorite.providerLabel} / ${favorite.modelLabel}`;
}

export function resolveFavoriteModels(
  modelRegistry: any,
  currentModel?: any,
): FavoriteModelChoice[] {
  return FAVORITE_MODELS.map((favorite) => ({
    ...favorite,
    model: modelRegistry.find(favorite.provider, favorite.modelId),
    current:
      currentModel?.provider === favorite.provider &&
      currentModel?.id === favorite.modelId,
  }));
}

export async function activateFavoriteModel(
  pi: any,
  ctx: any,
  choice: FavoriteModelChoice,
): Promise<boolean> {
  const label = favoriteModelLabel(choice);
  if (!choice.model) {
    ctx.ui.notify(
      `${label} is not available in Pi's current model catalog`,
      "warning",
    );
    return false;
  }
  if (choice.current) {
    ctx.ui.notify(`${label} is already active`, "info");
    return true;
  }
  const success = await pi.setModel(choice.model);
  ctx.ui.notify(
    success
      ? `Switched to ${label}`
      : `No configured authentication for ${choice.providerLabel}`,
    success ? "info" : "warning",
  );
  return success;
}

export async function selectFavoriteModel(
  pi: any,
  ctx: any,
  selectPalette: PaletteSelector,
): Promise<void> {
  const choices = resolveFavoriteModels(ctx.modelRegistry, ctx.model);
  const items = choices.map((choice) => ({
    id: `${choice.provider}/${choice.modelId}`,
    label: favoriteModelLabel(choice),
    description: choice.current
      ? "This model is already active. Selecting it leaves the model unchanged."
      : choice.model
        ? "Switch to this model for the current conversation and save it as the default for future sessions."
        : "This favorite is not in Pi’s current model catalog, so it cannot become the active model.",
    category: choice.current ? "CURRENT" : choice.model ? "MODEL" : "MISSING",
  }));
  const selected = await selectPalette(ctx, items, "Favorite models");
  if (!selected) return;
  const choice = choices.find(
    (candidate) => `${candidate.provider}/${candidate.modelId}` === selected.id,
  );
  if (choice) await activateFavoriteModel(pi, ctx, choice);
}
