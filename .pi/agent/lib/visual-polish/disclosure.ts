/** Shared disclosure glyphs for clickable chat and sidebar headings. */
export const DISCLOSURE = { collapsed: "▸", expanded: "▾" } as const;
export function disclosure(expanded: boolean): string {
  return expanded ? DISCLOSURE.expanded : DISCLOSURE.collapsed;
}
