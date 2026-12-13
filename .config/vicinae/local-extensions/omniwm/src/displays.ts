export type Display = {
  id: string; name: string; isCurrent: boolean;
  frame: { x: number; y: number };
  activeWorkspace?: { rawName: string };
};

// Cycle from left to right, breaking ties from top to bottom; wrap in either direction.
export function adjacentDisplay(displays: Display[], from: string | undefined, way: 'next' | 'previous') {
  const ordered = [...displays].sort((a, b) => a.frame.x - b.frame.x || a.frame.y - b.frame.y || a.id.localeCompare(b.id));
  const i = ordered.findIndex((display) => display.id === from);
  const current = i >= 0 ? i : ordered.findIndex((display) => display.isCurrent);
  if (current < 0) return undefined;
  return ordered[(current + (way === 'next' ? 1 : -1) + ordered.length) % ordered.length];
}
