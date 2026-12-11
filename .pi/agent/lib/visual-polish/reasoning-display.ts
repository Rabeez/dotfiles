import {
  APPEARANCE_CONFIG_PATH, readAppearanceSync, updateAppearanceSync,
  type AppearanceConfig, type ReasoningDisplayMode,
} from "../config/appearance.ts";

/** Global display preference only: never changes model reasoning effort/context. */
export class ReasoningDisplayController {
  private mode: ReasoningDisplayMode;
  private readonly path: string;
  private readonly onChange?: (appearance: AppearanceConfig) => void;

  constructor(options: { path?: string; onChange?: (appearance: AppearanceConfig) => void } = {}) {
    this.path = options.path ?? APPEARANCE_CONFIG_PATH;
    this.onChange = options.onChange;
    this.mode = readAppearanceSync(this.path).reasoningDisplay;
  }

  getMode(): ReasoningDisplayMode { return this.mode; }

  setMode(mode: ReasoningDisplayMode): ReasoningDisplayMode {
    const config = updateAppearanceSync((current) => ({ ...current, reasoningDisplay: mode }), this.path);
    this.mode = config.reasoningDisplay;
    this.onChange?.(config);
    return this.mode;
  }

  toggle(): ReasoningDisplayMode {
    return this.setMode(this.mode === "full" ? "minimized" : "full");
  }
}
