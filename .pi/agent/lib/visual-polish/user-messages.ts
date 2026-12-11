import { UI_COLORS } from "./colors.ts";
import { Container } from "@earendil-works/pi-tui";
import { CollapsibleToolResultComponent } from "./collapsible.ts";
import { RoundedPanel } from "./panels.ts";

const USER_PATCH = Symbol.for("rabeez.pi.user-message-frames");

function subagentNotice(text: string, theme: any): string | undefined {
  // Only the extension's explicit machine-generated envelope is compacted.
  if (!/^<pi_subagents_notice\s[^>]*origin="automated message from the pi-subagents extension/.test(text)) return undefined;
  const match = /Background task (completed|failed):\s*\*\*([^*]+)\*\*/.exec(text);
  const status = match?.[1];
  const role = match?.[2] ?? "Subagent notification";
  return `${theme.fg(UI_COLORS.muted, "")} ${theme.fg(UI_COLORS.secondary, theme.bold(role))}${status ? theme.fg(status === "failed" ? UI_COLORS.error : UI_COLORS.muted, ` · ${status}`) : ""}`;
}

/** A narrow compatibility hook: wrap native children, preserving OSC133 and hit testing. */
export function installUserMessageFrames(UserMessage: any, getTheme: () => any): () => void {
  const prototype = UserMessage?.prototype;
  if (!prototype || typeof prototype.render !== "function") return () => {};
  prototype[USER_PATCH]?.restore?.();
  const original = prototype.render;
  const wrapped = new Map<any, { panel: RoundedPanel | CollapsibleToolResultComponent; inner: Container; expanded: boolean }>();
  function patched(this: any, width: number): string[] {
    const theme = getTheme();
    if (width >= 10 && this.text?.trim() && Array.isArray(this.children)) {
      let state = wrapped.get(this);
      if (!state || this.children.length !== 1 || this.children[0] !== state.panel) {
        const inner = new Container();
        for (const child of this.children) inner.addChild(child);
        const notice = subagentNotice(this.text, theme);
        if (notice) {
          const heading = (expanded: boolean) => `${theme.fg(UI_COLORS.secondary, expanded ? "▾" : "▸")} ${notice}`;
          const panel = new CollapsibleToolResultComponent(heading, () => inner, theme);
          state = { inner, panel, expanded: false };
          const current = state;
          panel.setToggleHandler((expanded) => { current.expanded = expanded; });
        } else state = { inner, panel: new RoundedPanel(inner, theme, theme.fg(UI_COLORS.primary, theme.bold("You")), 0, "userMessage"), expanded: false };
        this.children = [state.panel];
        wrapped.set(this, state);
      }
      if (state.panel instanceof CollapsibleToolResultComponent) {
        const notice = subagentNotice(this.text, theme)!;
        state.panel.update((expanded) => `${theme.fg(UI_COLORS.secondary, expanded ? "▾" : "▸")} ${notice}`, () => state!.inner, theme, state.expanded, 1);
      } else state.panel.update(state.inner, theme, theme.fg(UI_COLORS.primary, theme.bold("You")), 0);
    } else {
      const state = wrapped.get(this);
      if (state && this.children?.[0] === state.panel) this.children = [...state.inner.children];
      wrapped.delete(this);
    }
    return original.call(this, width);
  }
  const state = {
    restore() {
      if (prototype.render === patched) prototype.render = original;
      for (const [instance, state] of wrapped) {
        if (instance.children?.[0] === state.panel) instance.children = [...state.inner.children];
        instance.invalidate?.();
      }
      wrapped.clear();
      if (prototype[USER_PATCH] === state) delete prototype[USER_PATCH];
    },
  };
  prototype.render = patched;
  prototype[USER_PATCH] = state;
  return state.restore;
}

