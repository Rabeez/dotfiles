import type { Keybinding, KeybindingsManager } from "@earendil-works/pi-tui";

export const PALETTE_SHORTCUT = "ctrl+p";
export const SIDEBAR_SHORTCUT = "ctrl+shift+b";

export function formatShortcut(key: string): string {
  return key.split("+").map((part) => {
    if (part.toLowerCase() === "alt" && process.platform === "darwin") return "Option";
    return part.charAt(0).toUpperCase() + part.slice(1);
  }).join("+");
}

export function bindingText(bindings: Pick<KeybindingsManager, "getKeys">, action: Keybinding): string {
  return bindings.getKeys(action).map(formatShortcut).join(" / ");
}
